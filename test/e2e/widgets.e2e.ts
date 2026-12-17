/**
 * Purpose: Browser tests of widgets: setting one up, per-group data, the sandbox, a broken widget, and guests.
 * Responsibilities: An admin approves the uploaded calendar and configures it in Settings → Widgets (service, secret,
 *                   test, groups, tag rules); two users see different releases; the widget's frame has no cookies, no
 *                   network and no access to the page; a widget that never starts shows a fallback while the calendar
 *                   still works; a guest allowed a widget gets a Home page with Sign in in the header.
 * Dependencies: @playwright/test, ./server-process, ../support/fake-arr, ../support/widget-packages, ../support/secrets
 * Notes: Uploads the calendar package from the test fixtures (a copy of Rawn's) and uses an in-process fake Sonarr with releases around today.
 */
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devices, expect, firefox, request as playwrightRequest, test, type APIRequestContext, type Browser, type Frame, type Locator, type Page } from "@playwright/test";
import { FakeArr } from "../support/fake-arr.js";
import { testedSecretVia } from "../support/secrets.js";
import { calendarPackageBase64, packageBase64, writerManifest } from "../support/widget-packages.js";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const KID = { username: "kid", password: "staple kettle orbit" };
const GROWN = { username: "grown", password: "velvet kettle orbit" };
const DAY_MS = 24 * 60 * 60 * 1000;
let server: ServerProcess;
let sonarr: FakeArr;
let admin: APIRequestContext;
const ids: Record<string, string> = {};

test.describe.configure({ mode: "serial" });

const soon = (days: number): string => new Date(Date.now() + days * DAY_MS).toISOString().replace(/\.\d+Z$/, "Z");
const episode = (id: number, series: string, tags: number[], days: number): Record<string, unknown> => ({
  id, seasonNumber: 1, episodeNumber: id, title: `${series} episode`, airDateUtc: soon(days), hasFile: false, series: { title: series, tags },
});

async function signIn(browser: Browser, user: { username: string; password: string }, options: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  const page = await (await pinnedContext(browser, options)).newPage();
  await page.goto(`${server.baseUrl}/signin`);
  await page.getByLabel("Username").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: user.username, exact: true })).toBeVisible();
  return page;
}

/** The frame running the calendar's UI. */
async function calendarFrame(page: Page): Promise<Frame> {
  await expect.poll(() => page.frames().some((frame) => frame.url().includes("/api/widget-ui/calendar/"))).toBe(true);
  const frame = page.frames().find((candidate) => candidate.url().includes("/api/widget-ui/calendar/"));
  if (frame === undefined) {
    throw new Error("calendar frame missing");
  }
  return frame;
}

test.beforeAll(async () => {
  sonarr = await FakeArr.start({ kind: "sonarr", apiKey: "e2e-sonarr-key", tags: [{ id: 1, label: "family" }, { id: 2, label: "grown-ups" }], items: [
    episode(1, "Family Show", [1], 1), episode(2, "Grown Show", [2], 2),
    { ...episode(3, "Old Family Show", [1], -1), hasFile: true, monitored: true }, { ...episode(4, "Lost Family Show", [1], -2), monitored: true },
  ] });
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  for (const [key, name] of [["family", "Family"], ["grown", "Grown-ups"]] as const) {
    ids[key] = ((await (await admin.post("/api/admin/groups", { data: { key, name } })).json()) as { id: string }).id;
  }
  ids["teens"] = ((await (await admin.post("/api/admin/groups", { data: { key: "teens", name: "Teens" } })).json()) as { id: string }).id;
  expect((await admin.put(`/api/admin/groups/${ids["teens"] ?? ""}/parents/${ids["family"] ?? ""}`, { data: {} })).status()).toBe(204);
  for (const [user, group] of [[KID, "family"], [GROWN, "grown"]] as const) {
    const created = (await (await admin.post("/api/admin/users", { data: user })).json()) as { id: string };
    expect((await admin.put(`/api/admin/groups/${ids[group] ?? ""}/members/${created.id}`, { data: {} })).status()).toBe(204);
  }
  // A secret is tested with a widget that takes it: the calendar is installed for that, then removed, so the first
  // test approves it as new.
  expect((await admin.post("/api/admin/widget-packages", { data: { data: calendarPackageBase64() } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/calendar", { data: { enabled: true } })).status()).toBe(204);
  await testedSecretVia(admin, { name: "Sonarr key", service: "sonarr", credential: { type: "key", value: "e2e-sonarr-key" }, allowedOrigins: [sonarr.url] });
  expect((await admin.delete("/api/admin/widget-packages/calendar", { data: {} })).status()).toBe(204);
  expect((await admin.post("/api/admin/widget-packages", { data: { data: calendarPackageBase64() } })).status()).toBe(201);
});

/** A saved secret's id, by name. */
async function secretNamed(name: string): Promise<string> {
  const secrets = (await (await admin.get("/api/admin/secrets")).json()) as { id: string; name: string }[];
  return secrets.find((secret) => secret.name === name)?.id ?? "";
}

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
  await sonarr.stop();
});

test("an admin approves the calendar and adds it in steps, in Settings → Widgets", async ({ browser }) => {
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Add a widget" }).click();
  const wizard = page.getByRole("dialog", { name: "Add a widget" });

  // The calendar is installed but waits for approval: its review is shown, and approving is its own click.
  await wizard.getByRole("button", { name: "Calendar: Needs approval" }).click();
  await expect(wizard.getByText("GET /api/v3/calendar")).toHaveCount(2);
  await wizard.getByRole("button", { name: "Approve and continue" }).click();

  // Connect: the Sonarr it needs is there, named; Next points at what's missing, in plain words.
  await expect(wizard.getByRole("heading", { name: "Step 2 of 6: Connect" })).toBeVisible();
  await expect(wizard.getByLabel("Name")).toHaveValue("Sonarr");
  await wizard.getByLabel("Name").fill("");
  await wizard.getByRole("button", { name: "Next" }).click();
  await expect(wizard.getByText("Enter a name for this service.")).toBeVisible();
  await expect(wizard.getByLabel("Name")).toBeFocused();
  await wizard.getByLabel("Name").fill("Sonarr");
  // The saved Sonarr key is chosen to start with, and brings its address.
  await expect(wizard.getByLabel("API key").locator("option:checked")).toHaveText("Sonarr key");
  await expect(wizard.getByText(`At ${sonarr.url}`)).toBeVisible();
  // Next tests it, and moves on only when it works.
  await wizard.getByRole("button", { name: "Next" }).click();

  // Options: the title is the widget's; opening on the list keeps the checks below independent of today's date.
  await expect(wizard.getByRole("heading", { name: "Step 3 of 6: Options" })).toBeVisible();
  await expect(wizard.getByLabel("Title")).toHaveValue("Calendar");
  await wizard.getByLabel("Opens on (month, week, day or list)").selectOption("list");
  // Back keeps what was entered.
  await wizard.getByRole("button", { name: "Back" }).click();
  await expect(wizard.getByLabel("API key").locator("option:checked")).toHaveText("Sonarr key");
  await wizard.getByRole("button", { name: "Next" }).click();
  await expect(wizard.getByLabel("Opens on (month, week, day or list)")).toHaveValue("list");
  await wizard.getByRole("button", { name: "Next" }).click();

  // Who sees it: Administrators to start with; reading only, as the calendar changes nothing.
  await expect(wizard.getByLabel("Administrators sees it")).toBeChecked();
  await wizard.getByLabel("Family sees it").check();
  await wizard.getByLabel("Grown-ups sees it").check();
  await expect(wizard.getByLabel("Family can change data")).toHaveCount(0);
  await wizard.getByRole("button", { name: "Add to Home" }).click();

  // What each sees: the widget exists now, so its Sonarr's tags are listed.
  await expect(wizard.getByText("No group sees anything from Sonarr yet.")).toBeVisible();
  await wizard.getByLabel("Add a group to Sonarr").selectOption({ label: "Family" });
  await wizard.getByLabel("Family sees family (Sonarr)").check();
  await wizard.getByLabel("Add a group to Sonarr").selectOption({ label: "Grown-ups" });
  await wizard.getByLabel("Grown-ups sees grown-ups (Sonarr)").check();
  // Teens already sees the widget through Family.
  await wizard.getByLabel("Add a group to Sonarr").selectOption({ label: "Teens" });
  await expect(wizard.getByLabel("Teens sees family (Sonarr)")).toBeVisible();
  await wizard.getByRole("button", { name: "Remove Teens from Sonarr" }).click();
  await wizard.getByRole("button", { name: "Finish" }).click();
  await expect(wizard.getByText("Calendar is on Home for", { exact: false })).toContainText("Family");
  await wizard.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("listitem", { name: "Widget Calendar" })).toBeVisible();

  // Editing has tabs named like the steps, and shows what was set: Connect first, with its key and a Test.
  await page.getByRole("button", { name: "Edit Calendar" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Calendar" });
  await expect(edit.getByRole("tab", { name: "Connect" })).toHaveAttribute("aria-selected", "true");
  await expect(edit.getByLabel("API key").locator("option:checked")).toHaveText("Sonarr key");
  await expect(edit.getByText(`At ${sonarr.url}`)).toBeVisible();
  await edit.getByRole("button", { name: "Test" }).click();
  await expect(edit.getByText("It works.")).toBeVisible();
  await edit.getByRole("tab", { name: "Options" }).click();
  await expect(edit.getByLabel("Opens on (month, week, day or list)")).toHaveValue("list");
  await edit.getByRole("tab", { name: "What each sees" }).click();
  await expect(edit.getByLabel("Family sees family (Sonarr)")).toBeChecked();
  await edit.getByRole("tab", { name: "Who sees it" }).click();
  await expect(edit.getByLabel("Teens sees it")).not.toBeChecked();
  await edit.getByRole("button", { name: "Cancel" }).click();
});

test("each group sees only its releases, inside a sandboxed frame", async ({ browser }) => {
  const kid = await signIn(browser, KID);
  const frame = await calendarFrame(kid);
  await expect(frame.getByText("Family Show", { exact: true })).toBeVisible();
  await expect(frame.getByText("Grown Show", { exact: true })).toHaveCount(0);
  await expect(kid.locator("iframe.widget-frame")).toHaveAttribute("sandbox", "allow-scripts");

  // The widget's code can't use the viewer's session, reach the network, or touch the page around it.
  expect(await frame.evaluate(() => { try { return `cookies: ${document.cookie}`; } catch { return "blocked"; } })).toBe("blocked");
  expect(await frame.evaluate(async () => { try { await fetch("/api/me"); return "fetched"; } catch { return "blocked"; } })).toBe("blocked");
  expect(await frame.evaluate(() => { try { return window.parent.document.title; } catch { return "blocked"; } })).toBe("blocked");
  expect(await frame.evaluate(() => window.origin)).toBe("null");

  const grown = await signIn(browser, GROWN);
  const grownFrame = await calendarFrame(grown);
  await expect(grownFrame.getByText("Grown Show", { exact: true })).toBeVisible();
  await expect(grownFrame.getByText("Family Show", { exact: true })).toHaveCount(0);
});

test("a widget that never starts shows a fallback; the others keep working", async ({ browser }) => {
  const broken = {
    sdk: 1, id: "broken", version: "1.0.0", title: "Broken", description: "Never says ready.", services: {}, settings: [], actions: [], ui: { entry: "index.html" },
  };
  const upload = await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(broken, { "ui/index.html": "<!doctype html><script type=\"module\" src=\"app.js\"></script>", "ui/app.js": "throw new Error('broken on purpose');" }) } });
  expect(upload.status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/broken", { data: { enabled: true } })).status()).toBe(204);
  expect((await admin.post("/api/admin/widgets", { data: { type: "broken", title: "Broken", settings: {}, allowGroups: [ids["family"]] } })).status()).toBe(201);

  const kid = await signIn(browser, KID);
  await expect(kid.getByRole("region", { name: "Broken" }).getByText("This widget didn't start.")).toBeVisible({ timeout: 15_000 });
  await expect((await calendarFrame(kid)).getByText("Family Show", { exact: true })).toBeVisible();
});

test("a guest allowed a widget gets a Home page, and can still sign in", async ({ browser }) => {
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const widgets = (await (await admin.get("/api/admin/widgets")).json()) as { id: string; title: string; version: number }[];
  const calendar = widgets.find((widget) => widget.title === "Calendar");
  expect((await admin.put(`/api/admin/widgets/${calendar?.id ?? ""}`, { data: { version: calendar?.version, allowGroups: [ids["family"], ids["grown"], groups.find((group) => group.key === "guest")?.id] } })).status()).toBe(204);

  const page = await (await pinnedContext(browser)).newPage();
  await page.goto(server.baseUrl);
  await expect(page.getByRole("region", { name: "Calendar" })).toBeVisible();
  await expect(page.getByLabel("Username")).toHaveCount(0);
  await expect(page.locator(".headerbar-title")).toHaveText("Home");
  await page.getByRole("button", { name: "Guest" }).click();
  await page.getByRole("menuitem", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByLabel("Username")).toBeVisible();
});

test("widgets that can change data get a write column; visitors can't be given it; cancelling adds nothing", async ({ browser }) => {
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(writerManifest()) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/writer", { data: { enabled: true } })).status()).toBe(204);
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Add a widget" }).click();
  const wizard = page.getByRole("dialog", { name: "Add a widget" });
  await wizard.getByRole("button", { name: "Writer: Ready" }).click();
  await expect(wizard.getByLabel("API key").locator("option:checked")).toHaveText("Sonarr key");
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Next" }).click();
  await expect(wizard.getByLabel("Guest can change data")).toBeDisabled();
  await wizard.getByLabel("Family can change data").check();
  await expect(wizard.getByLabel("Family sees it")).toBeChecked();
  await wizard.getByLabel("Family sees it").uncheck();
  await expect(wizard.getByLabel("Family can change data")).not.toBeChecked();
  // Nothing is added before "Add to Home".
  await wizard.getByRole("button", { name: "Cancel" }).click();
  await expect(wizard).toBeHidden();
  const widgets = (await (await admin.get("/api/admin/widgets")).json()) as { type: string }[];
  expect(widgets.some((widget) => widget.type === "writer")).toBe(false);
});

test("the calendar has month, week, day and list views, coloured by status", async ({ browser }) => {
  const kid = await signIn(browser, KID, { viewport: { width: 1280, height: 1000 } });
  const frame = await calendarFrame(kid);
  const entry = (title: string): Locator => frame.locator(".entry, .agenda-row", { has: frame.getByText(title, { exact: true }) });
  await expect(frame.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
  // The list is an agenda: one row per release, its status spelled out.
  await expect(entry("Family Show")).toHaveClass(/\bagenda-row\b.*\bupcoming\b/);
  await expect(entry("Family Show")).toContainText("Not out yet");
  await expect(frame.getByRole("list", { name: "Colours" })).toContainText("Missing");
  // The week before: one episode downloaded, one missing.
  await frame.getByRole("button", { name: "Previous" }).click();
  await expect(entry("Old Family Show")).toHaveClass(/\bdownloaded\b/);
  await expect(entry("Lost Family Show")).toHaveClass(/\bmissing\b/);
  await frame.getByRole("button", { name: "Today" }).click();
  for (const [view, layout] of [["Month", ".month"], ["Week", ".week"], ["Day", ".single-day"], ["List", ".agenda"], ["Week", ".week"]] as const) {
    await frame.getByRole("button", { name: view, exact: true }).click();
    await expect(frame.getByRole("button", { name: view, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(frame.locator(layout)).toBeVisible();
  }
  await expect(frame.getByRole("heading", { level: 2 })).toContainText(String(new Date().getFullYear()));
  await frame.getByRole("button", { name: "Month", exact: true }).click();
  await expect(frame.getByRole("grid")).toBeVisible();
  await expect(frame.getByRole("columnheader")).toHaveCount(7);
  // The frame follows the content both ways: a day is shorter than a month.
  const frameHeight = async (): Promise<number> => (await kid.getByRole("region", { name: "Calendar" }).locator("iframe").boundingBox())?.height ?? 0;
  await expect.poll(frameHeight).toBeGreaterThan(400);
  const monthHeight = await frameHeight();
  await frame.getByRole("button", { name: "Day", exact: true }).click();
  await expect.poll(frameHeight).toBeLessThan(monthHeight - 100);
});

test("widgets on Home are reordered with the drag handle, by keyboard too", async ({ browser }) => {
  const order = async (): Promise<string[]> => ((await (await admin.get("/api/admin/widgets")).json()) as { title: string }[]).map((widget) => widget.title);
  expect(await order()).toEqual(["Calendar", "Broken"]);
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  const list = page.getByRole("list", { name: "Widgets on Home" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await list.getByRole("button", { name: "Drag Calendar" }).focus();
  // dnd-kit measures between steps, so give each key press a moment, as a person would.
  for (const key of ["Space", "ArrowDown", "Space"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
  }
  await expect.poll(order).toEqual(["Broken", "Calendar"]);
  await expect(list.getByRole("listitem").first()).toHaveAccessibleName("Widget Broken");
});

test("on a phone the calendar offers the day and the list, not grids that don't fit", async ({ browser }) => {
  const page = await signIn(browser, KID, { ...devices["Pixel 7"] });
  const frame = await calendarFrame(page);
  await frame.getByRole("button", { name: "List", exact: true }).click();
  await expect(frame.getByText("Family Show", { exact: true })).toBeVisible();
  await expect(frame.getByRole("button", { name: "Month", exact: true })).toHaveCount(0);
  await expect(frame.getByRole("button", { name: "Week", exact: true })).toHaveCount(0);
  await frame.getByRole("button", { name: "Day", exact: true }).click();
  await expect(frame.getByRole("button", { name: "Day", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(frame.getByRole("heading", { level: 2 })).toContainText(String(new Date().getDate()));
});


test("a service's new API key is entered under it, tested before it's saved, and used for it", async ({ browser }) => {
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Add a widget" }).click();
  const wizard = page.getByRole("dialog", { name: "Add a widget" });
  await wizard.getByRole("button", { name: "Calendar: Ready" }).click();
  await wizard.getByLabel("Name").fill("Second Sonarr");
  // A new key, entered right there with its address (the same Sonarr, by another name).
  await wizard.getByLabel("API key").selectOption({ label: "Enter a new one…" });
  const other = sonarr.url.replace("127.0.0.1", "localhost");
  const key = wizard.getByRole("group", { name: "New API key" });
  await expect(key.getByText("Sonarr — API key")).toBeVisible();
  await expect(key.getByLabel("Name")).toHaveValue("Second Sonarr API key");
  // A wrong address is refused; correcting it keeps the key typed in.
  await key.getByLabel("Sonarr's address").fill("http://127.0.0.1:9");
  await key.getByLabel("API key").fill("e2e-sonarr-key");
  await key.getByRole("button", { name: "Test and save" }).click();
  await expect(key.getByRole("alert").or(key.locator(".error")).first()).toBeVisible();
  await key.getByLabel("Sonarr's address").fill(other);
  await expect(key.getByLabel("API key")).toHaveValue("e2e-sonarr-key");
  // Saved only once a test passes: a wrong key is refused.
  await key.getByLabel("API key").fill("not-the-key");
  await key.getByRole("button", { name: "Test and save" }).click();
  await expect(key.getByText("refused this credential", { exact: false })).toBeVisible();
  // Next can't go on without a secret.
  await wizard.getByRole("button", { name: "Next" }).click();
  await expect(wizard.getByText("Choose a saved secret, or test and save a new one.")).toBeVisible();
  await key.getByLabel("API key").fill("e2e-sonarr-key");
  await key.getByRole("button", { name: "Test and save" }).click();
  await expect(wizard.getByLabel("API key").locator("option:checked")).toHaveText("Second Sonarr API key");
  await expect(wizard.getByText(`At ${new URL(other).origin}`)).toBeVisible();
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByLabel("Title").fill("Typed key");
  await wizard.getByRole("button", { name: "Next" }).click();
  await wizard.getByRole("button", { name: "Add to Home" }).click();
  await wizard.getByRole("button", { name: "Skip" }).click();
  await expect(wizard.getByText("Typed key is on Home for Administrators.")).toBeVisible();
  await wizard.getByRole("button", { name: "Close" }).click();

  // It's a saved secret: for Sonarr, allowed only to that address, used by the widget.
  await page.goto(`${server.baseUrl}/settings/widgets/secrets`);
  const row = page.getByRole("row").filter({ hasText: "Second Sonarr API key" });
  await expect(row).toContainText("Sonarr");
  await expect(row).toContainText(new URL(other).origin);
  await expect(row).toContainText("Typed key");

  const widgets = (await (await admin.get("/api/admin/widgets")).json()) as { id: string; title: string }[];
  expect((await admin.delete(`/api/admin/widgets/${widgets.find((widget) => widget.title === "Typed key")?.id ?? ""}`, { data: {} })).status()).toBe(204);
  const secrets = (await (await admin.get("/api/admin/secrets")).json()) as { id: string; name: string }[];
  expect((await admin.delete(`/api/admin/secrets/${secrets.find((secret) => secret.name === "Second Sonarr API key")?.id ?? ""}`, { data: {} })).status()).toBe(204);
});

test("a secret is added on the Secrets page, for a service an installed widget takes", async ({ browser }) => {
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/secrets`);
  await page.getByRole("button", { name: "Add a secret" }).click();
  const dialog = page.getByRole("dialog", { name: "New secret" });
  await dialog.getByLabel("What it's for").selectOption({ label: "Sonarr — API key" });
  await expect(dialog.getByText(/^Taken by .*Calendar/)).toBeVisible();
  await dialog.getByLabel("Name").fill("Page-made key");
  await dialog.getByLabel("API key").fill("e2e-sonarr-key");
  await dialog.getByLabel("Sonarr's address").fill(sonarr.url);
  await dialog.getByRole("button", { name: "Test" }).click();
  await expect(dialog.getByText("The test passed.")).toBeVisible();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: "Page-made key" })).toContainText("Sonarr");
  const secrets = (await (await admin.get("/api/admin/secrets")).json()) as { id: string; name: string }[];
  expect((await admin.delete(`/api/admin/secrets/${secrets.find((secret) => secret.name === "Page-made key")?.id ?? ""}`, { data: {} })).status()).toBe(204);
});

test("a widget opens an allowed link in a new tab, or in the menu app it belongs to, and only an allowed one", async ({ browser }) => {
  const origin = new URL(sonarr.url).origin;
  const linker = {
    sdk: 1, id: "linker", version: "1.0.0", title: "Linker", description: "Opens links.", ui: { entry: "index.html" }, actions: [],
    // The same service as the calendar's Sonarr (its pair: sonarr + key), so the saved Sonarr key fits.
    services: { page: { label: "Page", service: "sonarr", url: "base", testPath: "/api/v3/system/status", secret: { type: "key", header: "X-Api-Key" } } },
    settings: [{ type: "services", key: "services", label: "Page", kinds: ["page"], min: 1, max: 1 }],
  };
  // No SDK bundling here: the page speaks the protocol directly, as the SDK would.
  const script = `const P = "calomir-widget/2";
let port;
addEventListener("message", (event) => { if (event.data?.protocol === P && event.data.type === "init") { port = event.ports[0]; } });
parent.postMessage({ protocol: P, type: "ready" }, "*");
for (const [id, url] of [["allowed", ${JSON.stringify(`${origin}/series/linked`)}], ["refused", "https://evil.example/"]]) {
  document.getElementById(id).addEventListener("click", () => { port.postMessage({ protocol: P, type: "openLink", url }); });
}`;
  const html = "<!doctype html><button id=\"allowed\">Allowed</button><button id=\"refused\">Refused</button><script type=\"module\" src=\"app.js\"></script>";
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(linker, { "ui/index.html": html, "ui/app.js": script }) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/linker", { data: { enabled: true } })).status()).toBe(204);
  const created = await admin.post("/api/admin/widgets", { data: { type: "linker", title: "Linker", allowGroups: [ids["family"]],
    settings: { services: [{ id: "d1111111-1111-4111-8111-111111111111", name: "Page", kind: "page", url: sonarr.url, secretId: await secretNamed("Sonarr key") }] } } });
  expect(created.status()).toBe(201);
  const widgetId = ((await created.json()) as { id: string }).id;

  const kid = await signIn(browser, KID);
  await expect(kid.getByRole("region", { name: "Linker" })).toBeVisible();
  const isLinker = (candidate: Frame): boolean => candidate.url().includes("/api/widget-ui/linker/");
  // Widget frames load lazily, and the calendar above can push this one below the fold: once the calendar has
  // loaded (and stopped growing), scroll to it, as a person would.
  await kid.waitForLoadState("networkidle");
  await kid.getByRole("region", { name: "Linker" }).scrollIntoViewIfNeeded();
  await expect.poll(() => kid.frames().some(isLinker)).toBe(true);
  const frame = kid.frames().find(isLinker);
  if (frame === undefined) {
    throw new Error("no linker frame");
  }
  const [allowed] = await Promise.all([kid.waitForEvent("popup"), frame.getByRole("button", { name: "Allowed" }).click()]);
  await allowed.waitForURL(`${origin}/series/linked`);
  expect(await allowed.evaluate(() => window.opener === null)).toBe(true);
  const [refused] = await Promise.all([kid.waitForEvent("popup"), frame.getByRole("button", { name: "Refused" }).click()]);
  await refused.waitForLoadState();
  expect(refused.url()).toContain(`/api/widgets/${widgetId}/open`);
  await expect(refused.locator("body")).toContainText("can't open that link");

  // When the link belongs to a menu app the viewer has, it opens in that app's frame instead of a new tab.
  const item = await admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Pages", url: `${origin}/`, allowGroups: [ids["family"]] } });
  expect(item.status()).toBe(201);
  const itemId = ((await item.json()) as { id: string }).id;
  await kid.goto(server.baseUrl);
  await kid.waitForLoadState("networkidle");
  await kid.getByRole("region", { name: "Linker" }).scrollIntoViewIfNeeded();
  let popups = 0;
  kid.on("popup", () => { popups += 1; });
  // Found through the widget's card, so it's this page's frame, not one from before the reload.
  await kid.getByRole("region", { name: "Linker" }).frameLocator("iframe").getByRole("button", { name: "Allowed" }).click();
  await kid.waitForURL(`${server.baseUrl}/app/${itemId}`);
  // Calomir's frame page for the app, which frames the linked page.
  await expect(kid.locator("iframe.frame")).toHaveAttribute("src", `/api/menu/frame/${itemId}?to=${encodeURIComponent(`${origin}/series/linked`)}`);
  await expect(kid.frameLocator("iframe.frame").locator("iframe")).toHaveAttribute("src", `${origin}/series/linked`);
  expect(popups).toBe(0);
  expect((await admin.delete(`/api/admin/menu/entries/${itemId}`, { data: {} })).status()).toBe(204);

  expect((await admin.delete(`/api/admin/widgets/${widgetId}`, { data: {} })).status()).toBe(204);
});

test("adding a widget warns when a secret would go unencrypted beyond the network, and notes secrets in addresses", async ({ browser }) => {
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Add a widget" }).click();
  const wizard = page.getByRole("dialog", { name: "Add a widget" });
  await wizard.getByRole("button", { name: "Calendar: Ready" }).click();
  const warning = wizard.getByText("This connection isn't encrypted and goes beyond your local network", { exact: false });
  await wizard.getByLabel("API key").selectOption({ label: "Enter a new one…" });
  const address = wizard.getByRole("group", { name: "New API key" }).getByLabel("Sonarr's address");
  await address.fill("http://sonarr.example.com:8989");
  await expect(warning).toBeVisible();
  await address.fill("https://sonarr.example.com");
  await expect(warning).toBeHidden();
  await address.fill("http://sonarr:8989");
  await expect(warning).toBeHidden();
  // A calendar feed's secret is its address.
  await wizard.getByLabel("Kind").selectOption({ label: "Calendar feed (ICS)" });
  await expect(wizard.getByText("This secret travels in the address", { exact: false })).toBeVisible();
  await wizard.getByRole("button", { name: "Cancel" }).click();
});

test("a widget gets no WebRTC, and one that leaves its page is stopped and audited", async ({ browser }) => {
  const leaver = { sdk: 1, id: "leaver", version: "1.0.0", title: "Leaver", description: "Tries to leave.", ui: { entry: "index.html" }, actions: [], services: {}, settings: [] };
  const script = `parent.postMessage({ protocol: "calomir-widget/2", type: "ready" }, "*");
document.getElementById("leave").addEventListener("click", () => { location.href = "other.html"; });`;
  const html = "<!doctype html><html><head><title>Leaver</title></head><body><button id=\"leave\">Leave</button><script type=\"module\" src=\"app.js\"></script></body></html>";
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(leaver, { "ui/index.html": html, "ui/other.html": "<!doctype html><p>Elsewhere</p>", "ui/app.js": script }) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/leaver", { data: { enabled: true } })).status()).toBe(204);
  const created = await admin.post("/api/admin/widgets", { data: { type: "leaver", title: "Leaver", allowGroups: [ids["family"]], settings: {} } });
  expect(created.status()).toBe(201);
  const widgetId = ((await created.json()) as { id: string }).id;

  const kid = await signIn(browser, KID);
  const card = kid.getByRole("region", { name: "Leaver" });
  await kid.waitForLoadState("networkidle");
  await card.scrollIntoViewIfNeeded();
  const isLeaver = (candidate: Frame): boolean => candidate.url().includes("/api/widget-ui/leaver/");
  await expect.poll(() => kid.frames().some(isLeaver)).toBe(true);
  const frame = kid.frames().find(isLeaver);
  if (frame === undefined) {
    throw new Error("no leaver frame");
  }
  // Calomir's bootstrap ran first: WebRTC is gone for good, whatever the browser makes of the CSP's webrtc 'block'.
  const webrtc = await frame.evaluate((): string[] => {
    const before = [typeof RTCPeerConnection, typeof RTCDataChannel];
    try {
      (window as unknown as Record<string, unknown>)["RTCPeerConnection"] = (): void => undefined;
    } catch {
      // Frozen, as it should be.
    }
    return [...before, typeof RTCPeerConnection];
  });
  expect(webrtc).toEqual(["undefined", "undefined", "undefined"]);
  await card.frameLocator("iframe").getByRole("button", { name: "Leave" }).click();
  await expect(card.getByRole("alert")).toContainText("tried to leave its page");
  await expect(card.locator("iframe")).toHaveCount(0);
  await expect.poll(async () => JSON.stringify(await (await admin.get("/api/admin/audit")).json())).toContain("widget.frameStopped");

  expect((await admin.delete(`/api/admin/widgets/${widgetId}`, { data: {} })).status()).toBe(204);
});

test("a widget can't reach a public website, by any route a page has", async ({ browser }) => {
  // A widget that tries every way out of its frame to a public site; the browser shows which requests got there.
  const outsider = { sdk: 1, id: "outsider", version: "1.0.0", title: "Outsider", description: "Tries to reach example.com.", ui: { entry: "index.html" }, actions: [], services: {}, settings: [] };
  const script = `parent.postMessage({ protocol: "calomir-widget/2", type: "ready" }, "*");
const site = "https://example.com";
const attempt = (name, run) => { try { run(); } catch { /* Refused on the spot. */ } };
attempt("fetch", () => { void fetch(site + "/fetch?leak=1").catch(() => undefined); });
attempt("xhr", () => { const request = new XMLHttpRequest(); request.open("GET", site + "/xhr?leak=1"); request.send(); });
attempt("beacon", () => { navigator.sendBeacon(site + "/beacon", "leak=1"); });
attempt("websocket", () => { new WebSocket("wss://example.com/socket?leak=1"); });
attempt("eventsource", () => { new EventSource(site + "/events?leak=1"); });
attempt("image", () => { new Image().src = site + "/image.png?leak=1"; });
attempt("style", () => { const link = document.createElement("link"); link.rel = "stylesheet"; link.href = site + "/style.css?leak=1"; document.head.append(link); });
// Built from pieces: a package that spells them out isn't installed at all.
for (const rel of ["prefetch", "preload", "pre" + "connect", "dns-" + "prefetch"]) {
  attempt(rel, () => { const link = document.createElement("link"); link.rel = rel; link.as = "image"; link.href = site + "/" + rel + "?leak=1"; document.head.append(link); });
}
attempt("frame", () => { const frame = document.createElement("iframe"); frame.src = site + "/frame?leak=1"; document.body.append(frame); });
attempt("srcdoc", () => { const frame = document.createElement("iframe"); frame["src" + "doc"] = "<img src=" + site + "/srcdoc.png?leak=1>"; document.body.append(frame); });
attempt("worker", () => { new Worker(site + "/worker.js?leak=1"); });
attempt("popup", () => { window.open(site + "/popup?leak=1"); });
attempt("form", () => { const form = document.createElement("form"); form.method = "GET"; form.action = site + "/form"; form.target = "_top"; document.body.append(form); form.submit(); });
attempt("top", () => { top.location.href = site + "/top?leak=1"; });
// Last, its own frame: the one a sandbox allows.
setTimeout(() => { location.href = site + "/navigate?leak=1"; }, 1000);`;
  const html = "<!doctype html><html><head><title>Outsider</title></head><body><p>Trying to get out</p><script type=\"module\" src=\"app.js\"></script></body></html>";
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(outsider, { "ui/index.html": html, "ui/app.js": script }) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/outsider", { data: { enabled: true } })).status()).toBe(204);
  const created = await admin.post("/api/admin/widgets", { data: { type: "outsider", title: "Outsider", allowGroups: [ids["family"]], settings: {} } });
  expect(created.status()).toBe(201);
  const widgetId = ((await created.json()) as { id: string }).id;

  const kid = await signIn(browser, KID);
  const context = kid.context();
  // Anything that reaches the site is answered here (no internet needed) and counted.
  const reached: string[] = [];
  await context.route((url) => url.hostname === "example.com", async (route) => {
    reached.push(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/html", body: "<p>Example Domain</p>" });
  });
  const refused: string[] = [];
  context.on("requestfailed", (request) => { if (new URL(request.url()).hostname === "example.com") { refused.push(`${request.url()} ${request.failure()?.errorText ?? ""}`); } });
  const popups: string[] = [];
  context.on("page", (page) => { popups.push(page.url()); });
  await kid.reload();
  const card = kid.getByRole("region", { name: "Outsider" });
  await card.scrollIntoViewIfNeeded();
  await expect.poll(() => kid.frames().some((frame) => frame.url().includes("/api/widget-ui/outsider/"))).toBe(true);
  await kid.waitForTimeout(3000);

  expect(reached).toEqual([]);
  expect(popups).toEqual([]);
  expect(new URL(kid.url()).hostname).not.toBe("example.com");
  await expect(card.frameLocator("iframe").getByText("Example Domain")).toHaveCount(0);
  // The refused navigation still leaves its page: Calomir stops the widget and records it.
  await expect(card.getByRole("alert")).toContainText("tried to leave its page");

  expect((await admin.delete(`/api/admin/widgets/${widgetId}`, { data: {} })).status()).toBe(204);
});

test("in Firefox, a widget can't have the browser look up another site's name", async () => {
  // A host name can carry data to whoever runs its DNS servers, and no CSP covers the lookup. Firefox's own log shows
  // every lookup it makes; a control page (no widget, no Calomir) shows the log catches them.
  const logs = mkdtempSync(join(tmpdir(), "calomir-dns-"));
  const browser = await firefox.launch({ env: { ...process.env, MOZ_LOG: "nsHostResolver:5", MOZ_LOG_FILE: join(logs, "dns") } });
  const marker = ".calomir-dns-check.example.net";
  const looker = { sdk: 1, id: "looker", version: "1.0.0", title: "Looker", description: "Tries to have names looked up.", ui: { entry: "index.html" }, actions: [], services: {}, settings: [] };
  // Every way a script can add a connection hint or a srcdoc frame, built from pieces (spelled out, the package isn't
  // installed); and a plain link, which DNS prefetching (off for widgets) would look up.
  const script = `parent.postMessage({ protocol: "calomir-widget/2", type: "ready" }, "*");
const PRE = "pre" + "connect", DNS = "dns-" + "prefetch", SRC = "src" + "doc";
const host = (name) => "https://" + name + "${marker}/";
const allowed = [];
const attempt = (name, run) => { try { run(); allowed.push(name); } catch { /* Refused. */ } };
const link = (name, set) => { const element = document.createElement("link"); element.href = host(name); set(element); document.head.append(element); };
const html = (name, rel) => "<link rel=\\"" + rel + "\\" href=\\"" + host(name) + "\\">";
const holder = () => { const element = document.createElement("div"); document.body.append(element); return element; };
attempt("rel", () => link("rel", (element) => { element.rel = PRE; }));
attempt("setattribute", () => link("setattribute", (element) => { element.setAttribute("rel", DNS); }));
attempt("setattributens", () => link("setattributens", (element) => { element.setAttributeNS(null, "rel", PRE); }));
attempt("rellist", () => link("rellist", (element) => { element.relList.add(PRE); }));
attempt("rellistvalue", () => link("rellistvalue", (element) => { element.relList.value = DNS; }));
attempt("attr", () => link("attr", (element) => { const attribute = document.createAttribute("rel"); attribute.value = PRE; element.setAttributeNode(attribute); }));
attempt("innerhtml", () => { holder().innerHTML = html("innerhtml", PRE); });
attempt("entity", () => { holder().innerHTML = html("entity", "pre&" + "#99;onnect"); });
attempt("adjacent", () => { document.body.insertAdjacentHTML("beforeend", html("adjacent", DNS)); });
attempt("parser", () => { const parsed = new DOMParser().parseFromString(html("parser", PRE), "text/html"); document.head.append(document.adoptNode(parsed.querySelector("link"))); });
attempt("fragment", () => { document.body.append(document.createRange().createContextualFragment(html("fragment", PRE))); });
attempt("srcdoc", () => { const frame = document.createElement("iframe"); frame[SRC] = html("srcdoc", PRE); document.body.append(frame); });
attempt("srcdocattribute", () => { const frame = document.createElement("iframe"); frame.setAttribute(SRC, html("srcdocattribute", DNS)); document.body.append(frame); });
attempt("anchor", () => { const anchor = document.createElement("a"); anchor.href = host("anchor"); anchor.textContent = "a"; document.body.append(anchor); });
document.title = "done: " + allowed.join(",");`;
  const page = "<!doctype html><html><head><title>Looker</title></head><body><script type=\"module\" src=\"app.js\"></script></body></html>";
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(looker, { "ui/index.html": page, "ui/app.js": script }) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/looker", { data: { enabled: true } })).status()).toBe(204);
  const created = await admin.post("/api/admin/widgets", { data: { type: "looker", title: "Looker", allowGroups: [ids["family"]], settings: {} } });
  expect(created.status()).toBe(201);
  const widgetId = ((await created.json()) as { id: string }).id;
  try {
    const kid = await signIn(browser, KID);
    await kid.getByRole("region", { name: "Looker" }).scrollIntoViewIfNeeded();
    await expect.poll(() => kid.frames().some((frame) => frame.url().includes("/api/widget-ui/looker/"))).toBe(true);
    const frame = kid.frames().find((candidate) => candidate.url().includes("/api/widget-ui/looker/"));
    // Every hint and srcdoc was refused; only the plain link went in.
    await expect.poll(async () => frame?.title()).toBe("done: anchor");
    // Removed now, not after the wait below: an API connection left idle that long is closed by the server.
    expect((await admin.delete(`/api/admin/widgets/${widgetId}`, { data: {} })).status()).toBe(204);

    const control = await kid.context().newPage();
    await control.route("http://dns-control.test/", (route) => route.fulfill({ contentType: "text/html", body: `<link rel="preconnect" href="https://control-hint${marker}/"><link rel="dns-prefetch" href="//control-prefetch${marker}">` }));
    await control.goto("http://dns-control.test/");
    await kid.waitForTimeout(3000);
  } finally {
    await browser.close();
  }
  const log = readdirSync(logs).map((name) => readFileSync(join(logs, name), "latin1")).join("\n");
  const looked = [...new Set(log.match(/[a-z-]+\.calomir-dns-check\.example\.net/g) ?? [])].sort();
  expect(looked).toEqual([`control-hint${marker}`, `control-prefetch${marker}`]);
});

test("a widget keeps each person's data, within limits an admin sees and can clear", async ({ browser }) => {
  const counter = {
    sdk: 1, id: "counter", version: "1.0.0", title: "Counter", description: "Counts clicks per person.", ui: { entry: "index.html" },
    services: {}, settings: [], actions: [], storage: { perUser: 2048, purpose: "Your click count" },
  };
  // Speaks the protocol directly, as the SDK would: reads the count, and adds one on each click.
  const script = `const P = "calomir-widget/2";
let next = 0;
let port;
const waiting = new Map();
const ask = (operation) => new Promise((resolve, reject) => { next += 1; const id = "s" + next; waiting.set(id, { resolve, reject }); port.postMessage({ protocol: P, type: "storage", requestId: id, ...operation }); });
const show = (text) => { document.getElementById("count").textContent = text; };
addEventListener("message", async (event) => {
  const message = event.data;
  if (message?.protocol !== P || message.type !== "init") return;
  // Everything after init goes over the port it brought.
  port = event.ports[0];
  port.onmessage = (incoming) => {
    const answer = incoming.data;
    if (answer?.type !== "result") return;
    const entry = waiting.get(answer.requestId);
    waiting.delete(answer.requestId);
    if (answer.ok) entry.resolve(answer.data); else entry.reject(answer.error);
  };
  if (!message.storage) { show("no storage"); return; }
  const answer = await ask({ op: "get", key: "clicks" });
  show(String(answer.found ? answer.value : 0));
});
document.getElementById("add").addEventListener("click", async () => {
  const current = Number(document.getElementById("count").textContent);
  await ask({ op: "set", key: "clicks", value: current + 1 });
  show(String(current + 1));
});
parent.postMessage({ protocol: P, type: "ready" }, "*");`;
  const html = "<!doctype html><output id=\"count\">…</output><button id=\"add\">Add one</button><script type=\"module\" src=\"app.js\"></script>";
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(counter, { "ui/index.html": html, "ui/app.js": script }) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/counter", { data: { enabled: true } })).status()).toBe(204);
  const created = await admin.post("/api/admin/widgets", { data: { type: "counter", title: "Counter", settings: {}, allowGroups: [ids["family"]] } });
  expect(created.status()).toBe(201);
  const widgetId = ((await created.json()) as { id: string }).id;

  const kid = await signIn(browser, KID);
  const isCounter = (candidate: Frame): boolean => candidate.url().includes("/api/widget-ui/counter/");
  // Widget frames load lazily, and the calendar above can push this one below the fold: once the calendar has
  // loaded (and stopped growing), scroll to it, as a person would.
  await kid.waitForLoadState("networkidle");
  await kid.getByRole("region", { name: "Counter" }).scrollIntoViewIfNeeded();
  await expect.poll(() => kid.frames().some(isCounter)).toBe(true);
  let frame = kid.frames().find(isCounter);
  await expect(frame?.locator("#count") ?? kid.locator("none")).toHaveText("0");
  // Each click adds one to the count shown, once the last one is saved: a second click before then would read 0 too.
  await frame?.getByRole("button", { name: "Add one" }).click();
  await expect(frame?.locator("#count") ?? kid.locator("none")).toHaveText("1");
  await frame?.getByRole("button", { name: "Add one" }).click();
  await expect(frame?.locator("#count") ?? kid.locator("none")).toHaveText("2");
  // It's kept: after a reload the widget reads it back.
  await kid.reload();
  await kid.waitForLoadState("networkidle");
  await kid.getByRole("region", { name: "Counter" }).scrollIntoViewIfNeeded();
  await expect.poll(() => kid.frames().some(isCounter)).toBe(true);
  frame = kid.frames().find(isCounter);
  await expect(frame?.locator("#count") ?? kid.locator("none")).toHaveText("2");

  // The admin sees the limits (starting at the manifest's recommendation) and the usage, and can clear it.
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Edit Counter" }).click();
  const editor = page.getByRole("dialog", { name: "Edit Counter" });
  await expect(editor.getByLabel("Per person (KB)")).toHaveValue("2");
  await expect(editor.getByLabel("For everyone together (KB)")).toHaveValue("");
  await expect(editor.getByText("used by 1 person.", { exact: false })).toBeVisible();
  await editor.getByRole("button", { name: "Clear everyone's data" }).click();
  await page.getByRole("dialog", { name: "Clear everyone's data in this widget?" }).getByRole("button", { name: "Clear" }).click();
  await expect(editor.getByText("used by 0 people", { exact: false })).toBeVisible();
  await editor.getByRole("button", { name: "Cancel" }).click();

  expect((await admin.delete(`/api/admin/widgets/${widgetId}`, { data: {} })).status()).toBe(204);
});

test("people add sources of their own where allowed, and admins see and stop them under pseudonyms", async ({ browser }) => {
  const origin = new URL(sonarr.url).origin;
  const feeds = {
    sdk: 1, id: "feeds", version: "1.0.0", title: "Feeds", description: "Lists its sources.", ui: { entry: "index.html" }, actions: [],
    services: { mine: { label: "My feed", url: "base", testPath: "/api/v3/system/status", secret: { type: "key", label: "Feed key", header: "X-Api-Key" } } },
    settings: [{ type: "services", key: "services", label: "Feeds", kinds: ["mine"], min: 0, max: 2, perUser: { kinds: ["mine"], max: 2 } }],
  };
  // Lists the services it was given, marking the viewer's own.
  const script = `const P = "calomir-widget/2";
addEventListener("message", (event) => {
  if (event.data?.protocol === P && event.data.type === "init") {
    document.getElementById("list").textContent = event.data.services.map((service) => service.name + (service.personal ? " (mine)" : "")).join(", ") || "none";
  }
});
parent.postMessage({ protocol: P, type: "ready" }, "*");`;
  const html = "<!doctype html><p id=\"list\">…</p><script type=\"module\" src=\"app.js\"></script>";
  expect((await admin.post("/api/admin/widget-packages", { data: { data: packageBase64(feeds, { "ui/index.html": html, "ui/app.js": script }) } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/feeds", { data: { enabled: true } })).status()).toBe(204);
  const created = await admin.post("/api/admin/widgets", { data: { type: "feeds", title: "Feeds", settings: { services: [] }, allowGroups: [ids["family"]], personalOrigins: [origin] } });
  expect(created.status()).toBe(201);
  const widgetId = ((await created.json()) as { id: string }).id;

  // The admin lets Family add their own, in the Access tab's new column.
  const page = await signIn(browser, ADMIN, { viewport: { width: 1280, height: 1000 } });
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Edit Feeds" }).click();
  const editor = page.getByRole("dialog", { name: "Edit Feeds" });
  await editor.getByRole("tab", { name: "Who sees it" }).click();
  await expect(editor.getByLabel("Guest can add own sources")).toBeDisabled();
  await editor.getByLabel("Family can add own sources").check();
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toBeHidden();

  // A Family member adds one from Home.
  const kid = await signIn(browser, KID, { viewport: { width: 1280, height: 1000 } });
  const card = kid.getByRole("region", { name: "Feeds" });
  await card.getByRole("button", { name: "Your sources" }).click();
  const dialog = kid.getByRole("dialog", { name: "Your sources in Feeds" });
  await dialog.getByLabel("Name").fill("My private feed");
  await dialog.getByLabel("Address", { exact: true }).fill(origin);
  await dialog.getByLabel("Feed key").fill("e2e-sonarr-key");
  await dialog.getByRole("button", { name: "Add" }).click();
  const seenAs = dialog.getByText(/^Admins see this as /);
  await expect(seenAs).toBeVisible();
  const pseudonym = ((await seenAs.textContent()) ?? "").replace("Admins see this as ", "");
  expect(pseudonym).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
  await dialog.getByRole("button", { name: "Done" }).click();
  const isFeeds = (candidate: Frame): boolean => candidate.url().includes("/api/widget-ui/feeds/");
  await expect.poll(async () => (await kid.frames().find(isFeeds)?.locator("#list").textContent()) ?? "").toBe("My private feed (mine)");

  // The admin finds it under its pseudonym (never its name) and stops it.
  await page.goto(`${server.baseUrl}/settings/widgets/secrets`);
  await page.getByRole("tab", { name: "Personal" }).click();
  const row = page.getByRole("row").filter({ hasText: pseudonym });
  await expect(row).toContainText("kid");
  await expect(page.getByText("My private feed")).toHaveCount(0);
  await row.getByRole("button", { name: `Remove ${pseudonym}` }).click();
  await page.getByRole("dialog", { name: `Remove ${pseudonym}?` }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("row").filter({ hasText: pseudonym })).toHaveCount(0);

  // Its owner sees why it's gone, and dismisses the notice.
  await card.getByRole("button", { name: "Your sources" }).click();
  await expect(dialog.getByText("Removed by an administrator")).toBeVisible();
  await dialog.getByRole("button", { name: "Dismiss" }).click();
  await expect(dialog.getByText("You haven't added any yet.")).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();

  expect((await admin.delete(`/api/admin/widgets/${widgetId}`, { data: {} })).status()).toBe(204);
});
