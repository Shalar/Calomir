/**
 * Purpose: Browser tests of how Settings is organised and how its pages edit things.
 * Responsibilities: Users are added, edited and given a password in dialogs (with the server's refusal shown inside
 *                   the dialog); deleting asks through the shared confirmation (Cancel first, Escape closes); unknown
 *                   addresses land on a page that exists; See as previews someone's view and returns where it
 *                   started; a user with one permission sees only that section and page; Settings follows a German
 *                   browser.
 * Dependencies: @playwright/test, ./server-process
 */
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const AUDITOR = { username: "auditor", password: "violet kettle orbit staple" };
let server: ServerProcess;
let admin: APIRequestContext;

async function signIn(browser: Browser, user: { username: string; password: string }, locale = "en-US"): Promise<Page> {
  const context = await pinnedContext(browser, { locale, viewport: { width: 1280, height: 900 } });
  expect((await context.request.post(`${server.baseUrl}/api/auth/login`, { data: user })).status()).toBe(200);
  return context.newPage();
}

test.beforeAll(async () => {
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const group = (await (await admin.post("/api/admin/groups", { data: { key: "auditors", name: "Auditors" } })).json()) as { id: string };
  expect((await admin.put(`/api/admin/groups/${group.id}/permissions/audit.read`, { data: {} })).status()).toBe(204);
  const user = (await (await admin.post("/api/admin/users", { data: AUDITOR })).json()) as { id: string };
  expect((await admin.put(`/api/admin/groups/${group.id}/members/${user.id}`, { data: {} })).status()).toBe(204);
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
});

test("users are added, edited and given a password in dialogs, and deleting asks first", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings`);
  await expect(page).toHaveURL(/\/settings\/people\/users$/);
  await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Users & Groups" })).toHaveAttribute("aria-current", "page");

  await page.getByRole("button", { name: "Add user" }).click();
  const add = page.getByRole("dialog", { name: "Add a local user" });
  await expect(add.getByLabel("Username")).toBeFocused();
  await add.getByLabel("Username").fill("dana");
  await add.getByLabel("Display name (optional)").fill("Dana Example");
  await add.getByLabel("Password", { exact: true }).fill("violet kettle orbit staple");
  await expect(add.getByRole("meter", { name: "Password strength" })).toBeVisible();
  await add.getByRole("button", { name: "Add user" }).click();
  await expect(add).toHaveCount(0);
  const row = page.getByRole("row", { name: /Dana Example/ });
  await expect(row).toBeVisible();

  await page.getByRole("button", { name: "Edit dana" }).click();
  const edit = page.getByRole("dialog", { name: "Edit dana" });
  await edit.getByLabel("Display name").fill("Dana Renamed");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Dana Renamed/ })).toBeVisible();

  // A password the policy refuses: the reason shows in the dialog, which stays open.
  await page.getByRole("button", { name: "Set password for dana" }).click();
  const password = page.getByRole("dialog", { name: "New password for dana" });
  await password.getByLabel("New password").fill("short");
  await password.getByRole("button", { name: "Set password" }).click();
  await expect(password.getByRole("alert")).toBeVisible();
  await password.getByLabel("New password").fill("amber lantern meadow quartz");
  await password.getByRole("button", { name: "Set password" }).click();
  await expect(password).toHaveCount(0);

  // Your own account offers neither Disable nor Delete (and no See as).
  await page.getByRole("button", { name: `More for ${ADMIN.username}` }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem")).toHaveText(["Widget sources"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `More for ${ADMIN.username}` })).toBeFocused();

  // Deleting, from a row's More menu, asks: Cancel has focus first, and Escape closes the question.
  const deleteDana = async (): Promise<void> => {
    await page.getByRole("button", { name: "More for dana" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
  };
  await deleteDana();
  const confirm = page.getByRole("dialog", { name: "Delete Dana Renamed?" });
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("row", { name: /Dana Renamed/ })).toBeVisible();
  await deleteDana();
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("row", { name: /Dana Renamed/ })).toHaveCount(0);
});

test("Settings addresses that don't exist land on a page that does", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/no-such-section`);
  await expect(page).toHaveURL(/\/settings\/people\/users$/);
  // A section on its own opens its first page.
  await page.goto(`${server.baseUrl}/settings/widgets`);
  await expect(page).toHaveURL(/\/settings\/widgets\/configuration$/);
});

test("someone with one permission sees only that section and page", async ({ browser }) => {
  const page = await signIn(browser, AUDITOR);
  await page.goto(`${server.baseUrl}/settings/people/users`);
  await expect(page).toHaveURL(/\/settings\/system\/audit-log$/);
  await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("link")).toHaveText(["System"]);
  // One page in the section: no row of page tabs, the page's heading names it.
  await expect(page.getByRole("navigation", { name: "Pages in this section" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();
});

test("Settings follows a German browser", async ({ browser }) => {
  const page = await signIn(browser, ADMIN, "de-DE");
  await page.goto(`${server.baseUrl}/settings/people/users`);
  await expect(page.getByRole("navigation", { name: "Bereiche der Einstellungen" }).getByRole("link", { name: "Benutzer & Gruppen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Benutzer", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Benutzer hinzufügen" }).click();
  await expect(page.getByRole("dialog", { name: "Lokalen Benutzer hinzufügen" }).getByLabel("Benutzername")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto(`${server.baseUrl}/settings/people/groups`);
  await expect(page.getByText("Prüfprotokoll lesen")).toBeVisible();
});

test("Automatic says which language it gives, and a choice reaches the browser's other tabs", async ({ browser }) => {
  const page = await signIn(browser, AUDITOR);
  const other = await page.context().newPage();
  await other.goto(`${server.baseUrl}/settings`);
  await expect(other.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();

  await page.goto(`${server.baseUrl}/account/profile`);
  const language = page.getByLabel("Language");
  await expect(language.getByRole("option", { name: "Automatic: English (your device's language)" })).toHaveCount(1);
  await language.selectOption("de");
  await expect(page.getByRole("heading", { name: "Profil", level: 1 })).toBeVisible();
  // The other tab follows without a reload.
  await expect(other.getByRole("heading", { name: "Prüfprotokoll", level: 1 })).toBeVisible();

  // Back to Automatic: the device's language (English) again, here and in the other tab.
  await page.getByLabel("Sprache").selectOption("");
  await expect(page.getByRole("heading", { name: "Profile", level: 1 })).toBeVisible();
  await expect(other.getByRole("heading", { name: "Audit log", level: 1 })).toBeVisible();
});

test("background jobs are listed, rescheduled, switched off and run on request", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/system/jobs`);
  const job = page.getByRole("article", { name: "Refresh the icon cache" });
  await expect(job.getByText("Hasn't run yet")).toBeVisible();
  await job.getByLabel("Runs").selectOption({ label: "Every day" });
  await expect(page.getByText("Saved how often Refresh the icon cache runs.")).toBeVisible();
  await job.getByRole("switch", { name: "Run Refresh the icon cache on its schedule" }).click();
  await expect(job.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await job.getByRole("button", { name: "Run now" }).click();
  // No menu icons come from other sites here, so there's nothing to fetch.
  await expect(job.getByText("0 refreshed, 0 couldn't be fetched (kept the cached copy)", { exact: false })).toBeVisible();
  await page.reload();
  await expect(job.getByLabel("Runs")).toHaveValue("24");
});

test("Updates shows the running version and channels, and automatic checks can be switched off", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/system/updates`);
  await expect(page.getByRole("heading", { name: "Updates", level: 1 })).toBeVisible();
  await expect(page.getByText("Running version")).toBeVisible();
  // An alpha starts on the cutting-edge channel (the running version's), until an admin chooses.
  await expect(page.getByLabel("Release channel")).toHaveValue("cuttingEdge");
  await expect(page.getByText("Also alphas and work in progress. For testers; not meant for general use.")).toBeVisible();
  const automatic = page.getByRole("switch", { name: "Check automatically" });
  await expect(automatic).toHaveAttribute("aria-checked", "true");
  await automatic.click();
  await expect(automatic).toHaveAttribute("aria-checked", "false");
  // The Jobs page shows the same job, switched off.
  await page.goto(`${server.baseUrl}/settings/system/jobs`);
  await expect(page.getByRole("article", { name: "Check for updates" }).getByRole("switch")).toHaveAttribute("aria-checked", "false");
});

test("an admin sees the dashboard as another user, read only, and stops previewing", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/people/users`);
  await page.getByRole("button", { name: `See Calomir as ${AUDITOR.username}` }).click();
  await expect(page).toHaveURL(`${server.baseUrl}/`);
  const banner = page.getByRole("status").filter({ hasText: "You're seeing Calomir as" });
  await expect(banner).toContainText(AUDITOR.username);
  await expect(banner).toContainText("read-only preview");
  // Their greeting, not the admin's.
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`Welcome, ${AUDITOR.username}`);
  // Still the admin's own account.
  await expect(page.getByRole("button", { name: ADMIN.username, exact: true })).toBeVisible();
  await banner.getByRole("button", { name: "Stop previewing" }).click();
  // Back where the preview started, ready to look at the next person.
  await expect(page).toHaveURL(`${server.baseUrl}/settings/people/users`);
  await expect(page.getByText("You're seeing Calomir as")).toHaveCount(0);
});

test("email is set up in Settings, and then sign-in offers a password reset that never says who exists", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/system/email`);
  await expect(page.getByLabel("Calomir's address")).toHaveValue(server.baseUrl);
  await page.getByRole("switch", { name: "Send email" }).click();
  await page.getByLabel("Mail server (SMTP host)").fill("127.0.0.1");
  await page.getByLabel("Sender address").fill("not an address");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter an address like calomir@example.com.")).toBeVisible();
  await page.getByLabel("Sender address").fill("calomir@example.com");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Saved\.$/ })).toBeVisible();

  const visitor = await (await pinnedContext(browser)).newPage();
  await visitor.goto(`${server.baseUrl}/signin`);
  await visitor.getByRole("link", { name: "Forgot your password?" }).click();
  await visitor.getByLabel("Username or email").fill("someone-who-does-not-exist");
  await visitor.getByRole("button", { name: "Send the link" }).click();
  await expect(visitor.getByText("If an account matches, a link is on its way.")).toBeVisible();
});

test("an admin uploads an icon, picks it for a menu item, and the menu shows it", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  const groups = (await (await page.request.get(`${server.baseUrl}/api/admin/groups`)).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  expect((await page.request.post(`${server.baseUrl}/api/admin/menu/entries`, { data: { kind: "item", label: "Homegrown", url: "https://homegrown.example", allowGroups: [administrators] } })).status()).toBe(201);

  await page.goto(`${server.baseUrl}/settings/appearance/icons`);
  await page.getByLabel("File").setInputFiles({ name: "Homegrown App.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#c33"/></svg>') });
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("homegrown-app");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(page.getByText("Uploaded homegrown-app.")).toBeVisible();
  await expect(page.getByRole("listitem", { name: "homegrown-app" }).getByText("custom-homegrown-app")).toBeVisible();

  await page.goto(`${server.baseUrl}/settings/menu/editor`);
  await page.getByRole("button", { name: "Edit Homegrown" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("group", { name: "Your icons" }).getByRole("button", { name: "homegrown-app" }).click();
  await expect(dialog.getByLabel("Icon", { exact: true })).toHaveValue("custom-homegrown-app");
  await dialog.getByRole("button", { name: "Save" }).click();
  const glyph = page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Homegrown" }).locator("img");
  await expect(glyph).toHaveAttribute("src", /\/api\/icons\/custom\/homegrown-app/);
  await expect.poll(async () => glyph.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
});

test("the groups outline nests groups under each parent, folds, highlights repeats and a selected group's line, and opens a group; Graph needs its variable", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  const make = async (key: string, name: string): Promise<string> => ((await (await page.request.post(`${server.baseUrl}/api/admin/groups`, { data: { key, name } })).json()) as { id: string }).id;
  const support = await make("support", "Support");
  const nights = await make("nights", "Nights");
  const tier = await make("tier-one", "Tier one");
  const trainee = await make("trainee", "Trainee");
  const edges: readonly (readonly [string, string])[] = [[tier, support], [tier, nights], [trainee, tier]];
  for (const [child, parent] of edges) {
    expect((await page.request.put(`${server.baseUrl}/api/admin/groups/${child}/parents/${parent}`, { data: {} })).status()).toBe(204);
  }

  // An old graph address opens the list: Graph isn't offered without CALOMIR_EXPERIMENTAL_GROUP_GRAPH.
  await page.goto(`${server.baseUrl}/settings/people/groups?view=graph`);
  await expect(page.getByRole("textbox", { name: "Filter groups" })).toBeVisible();
  const views = page.getByRole("group", { name: "How to show groups" });
  await expect(views.getByRole("button")).toHaveText(["List", "Outline"]);

  await views.getByRole("button", { name: "Outline" }).click();
  const outline = page.getByRole("list", { name: "Group inheritance outline" });
  const tierRows = outline.getByRole("button", { name: "Tier one", exact: true });
  await expect(tierRows).toHaveCount(2);
  const under = (parent: string): Locator => outline.getByRole("listitem").filter({ has: page.getByRole("button", { name: parent, exact: true }) }).first();
  await expect(under("Support")).toContainText("also inherits from Nights");
  await expect(under("Nights")).toContainText("also inherits from Support");
  // Its own inheritors are shown in its first place (groups come in name order: Nights); the second points there.
  await expect(under("Nights")).toContainText("Trainee");
  await expect(under("Support")).toContainText("what inherits from it is listed under Nights");
  await expect(outline.getByRole("button", { name: "Trainee", exact: true })).toHaveCount(1);

  // Pointing at a group lights up its other place.
  await tierRows.first().hover();
  await expect(outline.locator(".outline-row.match")).toHaveCount(2);

  // Folding hides what inherits from a group, in that place only.
  await outline.getByRole("button", { name: "Hide what inherits from Nights" }).click();
  await expect(tierRows).toHaveCount(1);
  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(outline.getByRole("button", { name: "Trainee", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(tierRows).toHaveCount(2);

  // Selecting a group keeps it, what it inherits from and what inherits from it lit, and fades the rest.
  const row = (name: string): Locator => outline.locator(".outline-row").filter({ has: page.getByRole("button", { name, exact: true }) });
  await outline.getByRole("button", { name: "Support", exact: true }).click();
  await expect(row("Support")).not.toHaveClass(/faded/);
  await expect(row("Trainee")).not.toHaveClass(/faded/);
  await expect(row("Nights")).toHaveClass(/faded/);
  await expect(row("Administrators")).toHaveClass(/faded/);
  await page.keyboard.press("Escape");
  await expect(outline.locator(".outline-row.faded")).toHaveCount(0);

  await tierRows.first().click();
  await expect(tierRows.first()).toHaveAttribute("aria-pressed", "true");
  // Both places of a group that appears twice are selected; Open shows only where it was clicked.
  await expect(outline.locator(".outline-row.selected")).toHaveCount(2);
  await expect(outline.getByRole("button", { name: "Open Tier one" })).toHaveCount(1);
  await outline.getByRole("button", { name: "Open Tier one" }).click();
  await expect(page).toHaveURL(new RegExp(`group=${tier}`));
  await expect(page.getByRole("heading", { name: "Tier one", level: 2 })).toBeVisible();
});

test("inheritance is added and removed from the groups outline, and loops aren't offered", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  for (const [key, name] of [["desk", "Desk"], ["desk-juniors", "Desk juniors"]] as const) {
    expect((await page.request.post(`${server.baseUrl}/api/admin/groups`, { data: { key, name } })).status()).toBe(201);
  }
  await page.goto(`${server.baseUrl}/settings/people/groups?view=outline`);
  const outline = page.getByRole("list", { name: "Group inheritance outline" });
  const juniors = outline.getByRole("button", { name: "Desk juniors", exact: true });
  await expect(juniors).toHaveCount(1);

  await outline.getByRole("button", { name: "Desk", exact: true }).click();
  await outline.getByRole("button", { name: "Add a group under Desk" }).click();
  await outline.getByRole("combobox", { name: "Group that will inherit from Desk" }).selectOption({ label: "Desk juniors" });
  await outline.getByRole("button", { name: "Add", exact: true }).click();
  // Wait for the change itself, not text: until it's saved, Desk's open picker also says "Desk juniors".
  await expect(outline.getByRole("combobox", { name: "Group that will inherit from Desk" })).toHaveCount(0);
  const deskItem = outline.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Desk", exact: true }) }).first();
  const underDesk = deskItem.getByRole("list").getByRole("button", { name: "Desk juniors", exact: true });
  // Now it's under Desk and nowhere else: it has a parent, so it left the top level.
  await expect(underDesk).toHaveCount(1);
  await expect(juniors).toHaveCount(1);

  // Desk inherits nothing from its own inheritor: the picker under Desk juniors leaves Desk out.
  await juniors.click();
  await outline.getByRole("button", { name: "Add a group under Desk juniors" }).click();
  const picker = outline.getByRole("combobox", { name: "Group that will inherit from Desk juniors" });
  await expect(picker.locator("option", { hasText: /^Desk$/ })).toHaveCount(0);
  await outline.getByRole("button", { name: "Cancel" }).click();

  await outline.getByRole("button", { name: "Desk juniors: stop inheriting from Desk" }).click();
  await expect(underDesk).toHaveCount(0);
  await expect(juniors).toHaveCount(1);
});
