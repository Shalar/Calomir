/**
 * Purpose: Browser tests of the real-time menu with two sessions side by side.
 * Responsibilities: An admin drags entries in Settings → Menu and a second user's sidebar follows without a
 *                   reload; a permission change removes items live; Guest items only show signed out;
 *                   frames stay mounted until closed; a site that refuses framing gets a new-tab message;
 *                   a stale move in a second editor shows the current menu; an entry's switch in the editor
 *                   turns it off and on for other users at once; an item can be given to one person by name.
 * Dependencies: @playwright/test, node:http, ./server-process
 * Notes: A small local web server plays the apps: /wiki can be framed (and keeps a counter), /blocked sends
 *        X-Frame-Options: DENY, which the dashboard server detects when the item is saved.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const VIEWER = { username: "viewer", password: "staple horse battery" };
let server: ServerProcess;
let apps: Server;
let appsBase = "";
let admin: APIRequestContext;
const ids: Record<string, string> = {};

const PAGE = (title: string): string => `<!doctype html><title>${title}</title><h1>${title}</h1><button onclick="this.textContent=String(Number(this.textContent)+1)">0</button>`;

/** Tall enough that drop targets never sit at the window edge, where dragging auto-scrolls the page. */
const VIEWPORT = { width: 1280, height: 1100 };

async function signIn(browser: Browser, user: { username: string; password: string }): Promise<Page> {
  const page = await (await pinnedContext(browser, { viewport: VIEWPORT })).newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: user.username, exact: true })).toBeVisible();
  return page;
}

async function created(response: Promise<{ status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<string> {
  const result = await response;
  expect(result.status(), await result.text()).toBe(201);
  return ((await result.json()) as { id: string }).id;
}

/** Drags with the mouse in small steps, as dnd-kit's pointer sensor needs. */
async function drag(page: Page, handle: Locator, target: Locator, where: "above" | "middle"): Promise<void> {
  // A new page's pointer rests at (0, 0), over the sidebar, which then widens over the editor and covers the drag
  // handles. Move it into the page first, and wait until the handle is what's under the pointer.
  await page.mouse.move(VIEWPORT.width - 20, VIEWPORT.height - 20);
  await handle.hover({ trial: true });
  const from = await handle.boundingBox();
  const to = await target.boundingBox();
  if (from === null || to === null) {
    throw new Error("drag source or target is not visible");
  }
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, where === "above" ? to.y + 4 : to.y + to.height / 2, { steps: 20 });
  await page.mouse.move(to.x + to.width / 2 + 1, where === "above" ? to.y + 3 : to.y + to.height / 2 + 1, { steps: 2 });
  await page.mouse.up();
}

/** The names of top-level sidebar entries (folders and items), in order. */
const sidebarLabels = (page: Page): Locator => page.getByRole("list", { name: "Menu" }).locator(":scope > li > a .nav-label, :scope > li > div > button .nav-label");

test.beforeAll(async () => {
  apps = createServer((request, response) => {
    if (request.url === "/blocked") {
      response.writeHead(200, { "content-type": "text/html", "x-frame-options": "DENY" }).end(PAGE("Blocked"));
      return;
    }
    response.writeHead(200, { "content-type": "text/html" }).end(PAGE(request.url === "/wiki" ? "Wiki" : "Other"));
  });
  await new Promise<void>((resolve) => apps.listen(0, "127.0.0.1", resolve));
  appsBase = `http://127.0.0.1:${String((apps.address() as AddressInfo).port)}`;

  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();

  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  ids["guest"] = groups.find((group) => group.key === "guest")?.id ?? "";
  ids["staff"] = await created(admin.post("/api/admin/groups", { data: { key: "staff", name: "Staff" } }));
  ids["viewer"] = await created(admin.post("/api/admin/users", { data: VIEWER }));
  expect((await admin.put(`/api/admin/groups/${ids["staff"]}/members/${ids["viewer"]}`, { data: {} })).status()).toBe(204);
  const item = async (label: string, path: string, extra: Record<string, unknown> = {}): Promise<string> =>
    created(admin.post("/api/admin/menu/entries", { data: { kind: "item", label, url: `${appsBase}${path}`, allowGroups: [ids["staff"]], ...extra } }));
  ids["wiki"] = await item("Wiki", "/wiki");
  ids["other"] = await item("Other", "/other");
  ids["blocked"] = await item("Blocked", "/blocked");
  ids["tools"] = await created(admin.post("/api/admin/menu/entries", { data: { kind: "folder", label: "Tools" } }));
  ids["lobby"] = await item("Lobby", "/other", { allowGroups: [ids["guest"]] });
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
  await new Promise<void>((resolve) => apps.close(() => { resolve(); }));
});

test("an admin's drags show up in another user's menu without a reload", async ({ browser }) => {
  const viewer = await signIn(browser, VIEWER);
  await expect(sidebarLabels(viewer)).toHaveText(["Wiki", "Other", "Blocked"]);

  const editor = await signIn(browser, ADMIN);
  await editor.goto(`${server.baseUrl}/settings/menu/editor`);
  const tree = editor.getByRole("list", { name: "Menu entries" });
  await drag(editor, tree.getByRole("button", { name: "Drag Blocked" }), tree.getByRole("listitem", { name: "Menu entry Wiki" }), "above");
  await expect(editor.getByText("Moved Blocked.")).toBeVisible();
  await expect(sidebarLabels(viewer)).toHaveText(["Blocked", "Wiki", "Other"]);

  await drag(editor, tree.getByRole("button", { name: "Drag Other" }), editor.getByRole("list", { name: "Items in Tools" }), "middle");
  await expect(editor.getByRole("list", { name: "Items in Tools" }).getByRole("listitem", { name: "Menu entry Other" })).toBeVisible();
  await expect(sidebarLabels(viewer)).toHaveText(["Blocked", "Wiki", "Tools"]);
  await viewer.getByRole("button", { name: "Tools" }).click();
  await expect(viewer.getByRole("list", { name: "Tools" }).getByRole("link", { name: "Other" })).toBeVisible();
});

test("a stale move in a second editor shows the current menu instead", async ({ browser }) => {
  const first = await signIn(browser, ADMIN);
  // Same session, same window size: in a default 720-pixel window the drop target sits at the bottom edge, and the
  // drag selects text instead of moving anything.
  const second = await (await pinnedContext(browser, { storageState: await first.context().storageState(), viewport: VIEWPORT })).newPage();
  await first.goto(`${server.baseUrl}/settings/menu/editor`);
  await second.goto(`${server.baseUrl}/settings/menu/editor`);
  const treeOf = (page: Page): Locator => page.getByRole("list", { name: "Menu entries" });
  await drag(first, treeOf(first).getByRole("button", { name: "Drag Wiki" }), treeOf(first).getByRole("listitem", { name: "Menu entry Blocked" }), "above");
  await expect(first.getByText("Moved Wiki.")).toBeVisible();
  await drag(second, treeOf(second).getByRole("button", { name: "Drag Wiki" }), treeOf(second).getByRole("listitem", { name: "Menu entry Lobby" }), "above");
  await expect(second.getByText("Someone else changed the menu meanwhile.")).toBeVisible();
  // The second editor now shows the menu as the first one left it (whatever earlier tests did to it).
  const order = async (page: Page): Promise<string[]> => treeOf(page).locator(":scope > li").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? ""));
  const expected = await order(first);
  await expect.poll(async () => order(second)).toEqual(expected);
});

test("an entry's switch in the menu editor turns it off and on for other users at once", async ({ browser }) => {
  const viewer = await signIn(browser, VIEWER);
  const nav = viewer.getByRole("navigation", { name: "Navigation" });
  await expect(nav.getByRole("link", { name: "Blocked" })).toBeVisible();

  const editor = await signIn(browser, ADMIN);
  await editor.goto(`${server.baseUrl}/settings/menu/editor`);
  const toggle = editor.getByRole("switch", { name: "Show Blocked" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(editor.getByText("Blocked is off.")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(nav.getByRole("link", { name: "Blocked" })).toHaveCount(0);

  // The edit dialog agrees with the switch.
  await editor.getByRole("button", { name: "Edit Blocked" }).click();
  await expect(editor.getByRole("dialog").getByLabel("Enabled")).not.toBeChecked();
  await editor.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  await toggle.press("Space");
  await expect(editor.getByText("Blocked is on.")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Blocked" })).toBeVisible();
});

test("an item can be given to one person, found by name in the allowed picker", async ({ browser }) => {
  const personal = await created(admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Personal", url: `${appsBase}/other`, allowGroups: [] } }));
  const viewer = await signIn(browser, VIEWER);
  const nav = viewer.getByRole("navigation", { name: "Navigation" });
  await expect(nav.getByRole("link", { name: "Wiki" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Personal" })).toHaveCount(0);

  const editor = await signIn(browser, ADMIN);
  await editor.goto(`${server.baseUrl}/settings/menu/editor`);
  await editor.getByRole("button", { name: "Edit Personal" }).click();
  const dialog = editor.getByRole("dialog");
  const allowed = dialog.getByRole("group", { name: "Allowed groups" });
  await expect(allowed.getByText("Type a name to find people.")).toBeVisible();
  await allowed.getByRole("textbox").fill("view");
  await allowed.getByRole("group", { name: "People for Allowed groups" }).getByLabel("viewer", { exact: false }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(editor.getByText("Saved Personal.", { exact: false })).toBeVisible();
  await expect(editor.getByRole("listitem", { name: "Menu entry Personal" }).getByText("Allowed: viewer", { exact: false })).toBeVisible();
  // The viewer's menu follows live, and only they get it.
  await expect(nav.getByRole("link", { name: "Personal" })).toBeVisible();
  expect((await admin.delete(`/api/admin/menu/entries/${personal}`, { data: {} })).status()).toBe(204);
  await expect(nav.getByRole("link", { name: "Personal" })).toHaveCount(0);
});

test("frames stay mounted until closed, and blocked sites get a new-tab message", async ({ browser }) => {
  const viewer = await signIn(browser, VIEWER);
  const nav = viewer.getByRole("navigation", { name: "Navigation" });
  await nav.getByRole("link", { name: "Wiki" }).click();
  // Each app sits in Calomir's frame page, which frames it.
  const wiki = viewer.frameLocator('iframe[title="Wiki"]').frameLocator("iframe");
  await wiki.getByRole("button").click();
  await wiki.getByRole("button").click();
  await expect(wiki.getByRole("button")).toHaveText("2");
  // The frame fills the area below the header (the window is 1100px tall, the header 56px).
  const frameBox = await viewer.locator('iframe[title="Wiki"]').boundingBox();
  expect(frameBox?.height ?? 0).toBeGreaterThan(1000);

  // "Other" may sit in the Tools folder (moved by the drag test), so open the folder when it's there.
  const tools = nav.getByRole("button", { name: "Tools" });
  if ((await tools.count()) > 0) {
    await tools.click();
  }
  await nav.getByRole("link", { name: "Other" }).click();
  await expect(viewer.frameLocator('iframe[title="Other"]').frameLocator("iframe").getByRole("heading", { name: "Other" })).toBeVisible();
  await expect(viewer.locator('iframe[title="Wiki"]')).toBeHidden();
  await nav.getByRole("link", { name: "Wiki" }).click();
  await expect(wiki.getByRole("button")).toHaveText("2");

  await viewer.getByRole("button", { name: "Close Wiki" }).click();
  await expect(viewer.locator('iframe[title="Wiki"]')).toHaveCount(0);
  await expect(viewer).toHaveURL(/\/app\//);

  await nav.getByRole("link", { name: "Blocked" }).click();
  const blocked = viewer.getByRole("region", { name: "Blocked can't be shown here" });
  await expect(blocked).toBeVisible();
  await expect(blocked.getByRole("link", { name: "Open Blocked in a new tab" })).toHaveAttribute("href", `${appsBase}/blocked`);
});

test("permission changes remove items live, and Guest items only show to signed-out visitors", async ({ browser }) => {
  const viewer = await signIn(browser, VIEWER);
  await expect(sidebarLabels(viewer)).toHaveCount(3);
  await expect(viewer.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Lobby" })).toHaveCount(0);

  const guest = await (await pinnedContext(browser)).newPage();
  await guest.goto(server.baseUrl);
  await expect(sidebarLabels(guest)).toHaveText(["Lobby"]);

  expect((await admin.delete(`/api/admin/groups/${ids["staff"] ?? ""}/members/${ids["viewer"] ?? ""}`, { data: {} })).status()).toBe(204);
  await expect(sidebarLabels(viewer)).toHaveCount(0);
});

test("a user whose password no longer meets their group's policy must change it first", async ({ browser }) => {
  const strict = await created(admin.post("/api/admin/groups", { data: { key: "strict", name: "Strict" } }));
  const erin = await created(admin.post("/api/admin/users", { data: { username: "erin", password: "staple horse battery" } }));
  expect((await admin.put(`/api/admin/groups/${strict}/members/${erin}`, { data: {} })).status()).toBe(204);
  const policy = { minLength: 24, minUppercase: 0, minLowercase: 0, minDigits: 0, minSymbols: 0, minStrength: 0, disallowUsername: true, requireMfa: false };
  expect((await admin.put(`/api/admin/password-policy/groups/${strict}`, { data: policy })).status()).toBe(200);

  const page = await (await pinnedContext(browser, { viewport: { width: 1280, height: 1100 } })).newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill("erin");
  await page.getByLabel("Password", { exact: true }).fill("staple horse battery");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Before you continue" })).toBeVisible();
  await expect(page.getByText("doesn't meet the password policy of Strict")).toBeVisible();
  await page.getByLabel("Current password").fill("staple horse battery");
  // The checklist follows the typing: too short first, then met.
  const requirements = page.getByRole("list", { name: "Password requirements" });
  await page.getByLabel("New password", { exact: true }).fill("short one");
  await expect(requirements.getByText("At least 24 characters (not met yet)")).toBeVisible();
  const next = "a much longer staple horse battery";
  await page.getByLabel("New password", { exact: true }).fill(next);
  await expect(requirements.getByText("At least 24 characters (met)")).toBeVisible();
  await expect(requirements.getByText("Doesn't contain the username (met)")).toBeVisible();
  await expect(page.getByRole("meter", { name: "Password strength" })).toBeVisible();
  await page.getByLabel("Confirm new password").fill(next);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByRole("button", { name: "erin", exact: true })).toBeVisible();
});

test("About opens from the account menu for users and guests, and only admins get Settings", async ({ browser }) => {
  const viewer = await signIn(browser, VIEWER);
  await expect(viewer.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await viewer.getByRole("button", { name: VIEWER.username, exact: true }).click();
  await viewer.getByRole("menuitem", { name: "About" }).click();
  const about = viewer.getByRole("dialog", { name: "About Calomir" });
  await expect(about.getByRole("link", { name: "selfh.st/icons" })).toHaveAttribute("href", "https://selfh.st/icons/");
  await about.getByRole("button", { name: "Close" }).click();
  await expect(about).toBeHidden();

  const guest = await (await pinnedContext(browser)).newPage();
  await guest.goto(server.baseUrl);
  await guest.getByRole("button", { name: "Guest", exact: true }).click();
  await guest.getByRole("menuitem", { name: "About" }).click();
  await expect(guest.getByRole("dialog", { name: "About Calomir" })).toBeVisible();
  await guest.keyboard.press("Escape");
  await expect(guest.getByRole("dialog", { name: "About Calomir" })).toBeHidden();
});

test("Settings stays loaded while an app is open: an open dialog keeps what was typed", async ({ browser }) => {
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  const lookup = await created(admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Lookup", url: `${appsBase}/wiki`, allowGroups: [administrators] } }));
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/widgets/secrets`);
  await page.getByRole("button", { name: "Add a secret" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Half-typed key");
  // Look something up in an app meanwhile.
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Lookup" }).click();
  await expect(page).toHaveURL(/\/app\//);
  await expect(page.getByRole("dialog")).toBeHidden();
  // The menu marks Settings as still loaded, like an open app.
  const settingsLink = page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Settings" });
  await expect(settingsLink).toHaveClass(/open-frame/);
  await settingsLink.click();
  await expect(page).toHaveURL(/\/settings\/widgets\/secrets$/);
  await expect(settingsLink).toHaveClass(/\bactive\b/);
  await expect(settingsLink).not.toHaveClass(/open-frame/);
  await expect(page.getByRole("dialog").getByLabel("Name")).toHaveValue("Half-typed key");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  // Its X closes Settings for good.
  await page.getByRole("toolbar").getByRole("button", { name: "Close Settings" }).click();
  await expect(page).toHaveURL(`${server.baseUrl}/`);
  await expect(settingsLink).not.toHaveClass(/open-frame/);
  expect((await admin.delete(`/api/admin/menu/entries/${lookup}`, { data: {} })).status()).toBe(204);
});

test("apps' up/down badges show on menu icons with the permission, and can be turned off", async ({ browser }) => {
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  // Calomir itself answers, so it's up; nothing listens on port 9.
  const up = await created(admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Answers", url: "https://answers.example/", pingUrl: `${server.baseUrl}/`, allowGroups: [administrators] } }));
  const down = await created(admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Silent", url: "https://silent.example/", pingUrl: "http://127.0.0.1:9/", allowGroups: [administrators] } }));
  const unpinged = await created(admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Unpinged", url: "https://unpinged.example/", allowGroups: [administrators] } }));
  const page = await signIn(browser, ADMIN);
  const nav = page.getByRole("navigation", { name: "Navigation" });
  await expect(nav.getByRole("link", { name: "Answers (up)" }).locator(".app-status.up")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Silent (down)" }).locator(".app-status.down")).toBeVisible();
  // No ping address, no badge.
  await expect(nav.getByRole("link", { name: "Unpinged", exact: true }).locator(".app-status")).toHaveCount(0);

  await page.goto(`${server.baseUrl}/account/appearance`);
  await page.getByRole("switch", { name: "Show whether apps are up on their menu icons" }).click();
  await expect(nav.locator(".app-status")).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Answers", exact: true })).toBeVisible();
  await page.getByRole("switch", { name: "Show whether apps are up on their menu icons" }).click();
  await expect(nav.locator(".app-status.up")).toHaveCount(1);

  for (const id of [up, down, unpinged]) {
    expect((await admin.delete(`/api/admin/menu/entries/${id}`, { data: {} })).status()).toBe(204);
  }
});
