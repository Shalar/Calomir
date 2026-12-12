/**
 * Purpose: In the browser, each permission opens exactly its Settings pages, and each of those loads without an error.
 * Responsibilities: One user per permission (Manage users without Reset passwords, to prove removing it counts); for
 *                   each, the Settings link shows only when they have a page; every page their permission is for
 *                   opens and loads its data with no error shown (and Set password only with Reset passwords); every
 *                   other page sends them elsewhere, or, with no page at all, says they have no access. On Users, a
 *                   helper finds the changing actions locked for users holding more than they do, and open for the rest.
 * Dependencies: @playwright/test, ./server-process, ./pinned-navigation
 * Notes: The pages per permission mirror frontend/src/admin/AdminArea.tsx; the server side of each permission is
 *        test/integration/permission-matrix.test.ts.
 */
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const NO_ACCESS = /^\s*You don't have access to any settings\.\s*$/;

/** Every Settings page, and the permission it's for. */
const PAGES: Readonly<Record<string, string>> = {
  "people/users": "users.manage", "people/groups": "groups.manage", "menu/editor": "menu.manage",
  "widgets/configuration": "widgets.manage", "widgets/installation": "widgets.manage", "widgets/secrets": "secrets.manage",
  "appearance/branding": "appearance.manage", "appearance/themes": "appearance.manage", "appearance/icons": "icons.manage",
  "system/sign-in": "settings.manage", "system/single-sign-on": "settings.manage", "system/email": "settings.manage",
  "system/repositories": "settings.manage", "system/jobs": "settings.manage", "system/updates": "settings.manage",
  "system/audit-log": "audit.read",
};

/** The permissions tested, each with what its group is granted (a refinement with its parent). */
const HOLDERS: readonly { readonly permission: string; readonly grants: readonly string[]; readonly remove?: readonly string[] }[] = [
  { permission: "users.manage", grants: ["users.manage"], remove: ["users.manage.passwords"] },
  { permission: "users.manage.passwords", grants: ["users.manage", "users.manage.passwords"] },
  { permission: "groups.manage", grants: ["groups.manage"] },
  { permission: "audit.read", grants: ["audit.read"] },
  { permission: "settings.manage", grants: ["settings.manage"] },
  { permission: "menu.manage", grants: ["menu.manage"] },
  { permission: "menu.status", grants: ["menu.status"] },
  { permission: "appearance.manage", grants: ["appearance.manage"] },
  { permission: "widgets.manage", grants: ["widgets.manage"] },
  { permission: "secrets.manage", grants: ["secrets.manage"] },
  { permission: "icons.manage", grants: ["icons.manage"] },
  { permission: "system.admin", grants: ["system.admin"] },
];

let server: ServerProcess;
let admin: APIRequestContext;

async function signIn(browser: Browser, user: { username: string; password: string }): Promise<Page> {
  const context = await pinnedContext(browser, { viewport: { width: 1280, height: 900 } });
  expect((await context.request.post(`${server.baseUrl}/api/auth/login`, { data: user })).status()).toBe(200);
  return context.newPage();
}

const userFor = (index: number): { username: string; password: string } => ({ username: `holder${String(index)}`, password: `staple kettle orbit lantern ${String(index)}` });

test.beforeAll(async () => {
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  for (const [index, holder] of HOLDERS.entries()) {
    const group = (await (await admin.post("/api/admin/groups", { data: { key: `holds-${String(index)}`, name: `Holds ${holder.permission}` } })).json()) as { id: string };
    for (const permission of holder.grants) {
      expect((await admin.put(`/api/admin/groups/${group.id}/permissions/${permission}`, { data: {} })).status()).toBe(204);
    }
    for (const permission of holder.remove ?? []) {
      await admin.delete(`/api/admin/groups/${group.id}/permissions/${permission}`, { data: {} });
    }
    const user = (await (await admin.post("/api/admin/users", { data: userFor(index) })).json()) as { id: string };
    expect((await admin.put(`/api/admin/groups/${group.id}/members/${user.id}`, { data: {} })).status()).toBe(204);
  }
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
});

for (const [index, holder] of HOLDERS.entries()) {
  test(`${holder.permission} opens exactly its Settings pages, and each loads`, async ({ browser }) => {
    const page = await signIn(browser, userFor(index));
    const held = new Set(holder.grants.includes("system.admin") ? Object.values(PAGES) : holder.grants);
    const own = Object.entries(PAGES).filter(([, permission]) => held.has(permission)).map(([path]) => path);
    await page.goto(server.baseUrl);
    const settingsLink = page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Settings", exact: true });
    await expect(settingsLink).toHaveCount(own.length === 0 ? 0 : 1);
    for (const path of Object.keys(PAGES)) {
      await page.goto(`${server.baseUrl}/settings/${path}`);
      await page.waitForLoadState("networkidle");
      if (own.includes(path)) {
        await expect(page, `${holder.permission} should open ${path}`).toHaveURL(`${server.baseUrl}/settings/${path}`);
        // Loaded without an error: nothing refused or failed on the page.
        await expect(page.locator("main [role=alert]"), `${holder.permission} on ${path}`).toHaveCount(0);
        if (path === "people/users") {
          // Setting someone's password needs Reset passwords on top of Manage users.
          const resets = holder.permission === "users.manage" ? 0 : 1;
          await expect(page.getByRole("button", { name: "Set password for admin" })).toHaveCount(resets);
        }
      } else if (own.length > 0) {
        await expect(page, `${holder.permission} shouldn't open ${path}`).not.toHaveURL(`${server.baseUrl}/settings/${path}`);
      } else {
        // No Settings page at all: Settings says so, and shows nothing else.
        await expect(page.locator("main"), `${holder.permission} on ${path}`).toHaveText(NO_ACCESS);
      }
    }
  });
}

test("Users locks the changing actions on users who hold more than the helper", async ({ browser }) => {
  // holder1 holds Manage users and Reset passwords; holder0 holds less, admin and holder3 (Read the audit log) more.
  const page = await signIn(browser, userFor(1));
  await page.goto(`${server.baseUrl}/settings/people/users`);
  const rowOf = (username: string): ReturnType<Page["locator"]> => page.locator("tbody tr").filter({ has: page.getByText(username, { exact: true }) });
  for (const [username, missing] of [["admin", "Full administrator"], ["holder3", "Read the audit log"]] as const) {
    const row = rowOf(username);
    await expect(row.getByText(`You can't change this user: they hold permissions you don't (${missing}).`)).toBeVisible();
    await expect(row.getByRole("button", { name: `Edit ${username}` })).toBeDisabled();
    await expect(row.getByRole("button", { name: `Set password for ${username}` })).toBeDisabled();
    await expect(row.getByRole("button", { name: `See Calomir as ${username}` })).toBeDisabled();
    await row.getByRole("button", { name: `More for ${username}` }).click();
    const menu = page.getByRole("menu", { name: `More for ${username}` });
    await expect(menu.getByRole("menuitem")).toHaveText(["Widget sources"]);
    await page.keyboard.press("Escape");
  }
  const open = rowOf("holder0");
  await expect(open.getByText("You can't change this user", { exact: false })).toHaveCount(0);
  await expect(open.getByRole("button", { name: "Edit holder0" })).toBeEnabled();
  await open.getByRole("button", { name: "More for holder0" }).click();
  await expect(page.getByRole("menu", { name: "More for holder0" }).getByRole("menuitem")).toHaveText(["Disable", "Widget sources", "Delete"]);
});
