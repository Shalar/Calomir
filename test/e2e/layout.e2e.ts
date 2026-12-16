/**
 * Purpose: Every page and the main dialogs keep their layout on a desktop, a tablet and a phone.
 * Responsibilities: Seed an instance with something in every list (groups, users, a menu folder and item, a secret,
 *                   a theme, a widget showing data, audit entries); then, for each screen, visit sign-in, Home, Account
 *                   and every Settings page (widgets' frames included), the account menu and the phone's navigation
 *                   drawer, open each page's Add, New, Edit and Review dialogs, and require no layout
 *                   problems (see layout-checks.ts): nothing scrolls sideways, no text squeezed or clipped, no control
 *                   cut off or covered, and on touch screens no button too small to tap.
 * Dependencies: @playwright/test, node:fs, ./server-process, ./layout-checks, ../support/fake-arr, ../support/secrets,
 *               ../support/widget-packages
 * Notes: A new Settings page must be added to PAGES (the test fails if Settings links to one it doesn't visit).
 *        Problems from all pages are reported together, so one run shows everything to fix.
 */
import { readFileSync } from "node:fs";
import { devices, expect, request as playwrightRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { FakeArr } from "../support/fake-arr.js";
import { testedSecretVia } from "../support/secrets.js";
import { calendarPackageBase64 } from "../support/widget-packages.js";
import { layoutProblems } from "./layout-checks.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const SERVICE = "e1111111-1111-4111-8111-111111111111";

/** Every page a signed-in admin can open. */
const PAGES = [
  "/", "/account/profile", "/account/security", "/account/appearance",
  "/settings/people/users", "/settings/people/groups", "/settings/menu/editor",
  "/settings/widgets/configuration", "/settings/widgets/installation", "/settings/widgets/secrets",
  "/settings/appearance/branding", "/settings/appearance/themes", "/settings/appearance/themes?builder=calomir", "/settings/appearance/icons",
  "/settings/system/sign-in", "/settings/system/single-sign-on", "/settings/system/email", "/settings/system/repositories",
  "/settings/system/jobs", "/settings/system/updates", "/settings/system/audit-log",
];

/** Buttons that open a dialog worth checking (one of each name per page). */
const OPENS_DIALOG = /^(Add|New|Edit|Review)\b/;

/** A device profile without its browser choice (a describe group can't switch browsers). */
function inChromium(device: (typeof devices)[string]): Omit<(typeof devices)[string], "defaultBrowserType"> {
  return Object.fromEntries(Object.entries(device).filter(([key]) => key !== "defaultBrowserType")) as Omit<(typeof devices)[string], "defaultBrowserType">;
}
const TABLET = inChromium(devices["iPad Mini"]);
const PHONE = inChromium(devices["Pixel 7"]);
const SCREENS = [
  { name: "desktop", profile: { viewport: { width: 1280, height: 800 } }, touch: false },
  { name: "tablet", profile: TABLET, touch: true },
  { name: "phone", profile: PHONE, touch: true },
] as const;

let server: ServerProcess;
let sonarr: FakeArr;

async function created(response: Promise<{ status(): number; json(): Promise<unknown>; text(): Promise<string> }>): Promise<string> {
  const answer = await response;
  expect(answer.status(), await answer.text()).toBe(201);
  return ((await answer.json()) as { id: string }).id;
}

async function seed(admin: APIRequestContext): Promise<void> {
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  const family = await created(admin.post("/api/admin/groups", { data: { key: "family", name: "Family" } }));
  await created(admin.post("/api/admin/groups", { data: { key: "grownups", name: "Grown-ups with a rather long group name" } }));
  const kid = await created(admin.post("/api/admin/users", { data: { username: "kid", password: "staple kettle orbit" } }));
  expect((await admin.put(`/api/admin/groups/${family}/members/${kid}`, { data: {} })).status()).toBe(204);
  const folder = await created(admin.post("/api/admin/menu/entries", { data: { kind: "folder", label: "Media" } }));
  await created(admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Sonarr", url: sonarr.url, parentId: folder, allowGroups: [administrators] } }));
  expect((await admin.post("/api/admin/widget-packages", { data: { data: calendarPackageBase64() } })).status()).toBe(201);
  expect((await admin.put("/api/admin/widget-packages/calendar", { data: { enabled: true } })).status()).toBe(204);
  const secret = await testedSecretVia(admin, { name: "Sonarr key", service: "sonarr", credential: { type: "key", value: "layout-key" }, allowedOrigins: [sonarr.url] });
  await created(admin.post("/api/admin/widgets", { data: { type: "calendar", title: "Coming up", allowGroups: [administrators, family], settings: { services: [{ id: SERVICE, name: "Sonarr", kind: "sonarr", url: sonarr.url, secretId: secret }] } } }));
  const harbor = JSON.parse(readFileSync("examples/themes/harbor.theme.json", "utf8")) as unknown;
  expect((await admin.post("/api/admin/themes", { data: { name: "harbor", document: harbor } })).status()).toBe(201);
}

test.beforeAll(async () => {
  sonarr = await FakeArr.start({ kind: "sonarr", apiKey: "layout-key", tags: [{ id: 1, label: "family" }], items: [] });
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  const admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  await seed(admin);
  await admin.dispose();
});

test.afterAll(async () => {
  await server.stop();
  await sonarr.stop();
});

/** Waits for a page to settle: the request burst over and fonts laid out. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => { await document.fonts.ready; });
}

for (const screen of SCREENS) {
  test.describe(`on a ${screen.name}`, () => {
    test.use(screen.profile);

    test(`every page and dialog keeps its layout on a ${screen.name}`, async ({ page }) => {
      test.setTimeout(240_000);
      const found: string[] = [];
      const check = async (where: string): Promise<void> => {
        for (const problem of await layoutProblems(page, screen.touch)) {
          found.push(`${where}: ${problem}`);
        }
        // Widgets draw in their own frames.
        for (const frame of page.frames().filter((candidate) => candidate !== page.mainFrame())) {
          const title = (await frame.frameElement().then((element) => element.getAttribute("title")).catch(() => null)) ?? frame.url();
          for (const problem of await layoutProblems(frame, screen.touch).catch(() => [])) {
            found.push(`${where} (in ${title}): ${problem}`);
          }
        }
      };

      await page.goto(`${server.baseUrl}/signin`);
      await settle(page);
      await check("/signin");
      await page.getByLabel("Username").fill(ADMIN.username);
      await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("button", { name: "admin" })).toBeVisible();

      // The account menu, and on touch screens the navigation drawer, each open over Home.
      await settle(page);
      await page.getByRole("button", { name: "admin" }).click();
      await check("/ (account menu open)");
      await page.keyboard.press("Escape");
      const openNavigation = page.getByRole("button", { name: "Open navigation" });
      if (await openNavigation.isVisible()) {
        await openNavigation.click();
        await expect(page.getByRole("navigation", { name: "Navigation" })).toBeInViewport();
        await page.waitForTimeout(250);
        await check("/ (navigation drawer open)");
        await page.keyboard.press("Escape");
      }

      const visited = new Set<string>();
      for (const path of PAGES) {
        await page.goto(`${server.baseUrl}${path}`);
        await settle(page);
        await check(path);
        visited.add(path.split("?")[0] ?? path);
        // Each page's dialogs: open one of each, check it, close it.
        const names = await page.locator("main button").evaluateAll((buttons) => buttons
          .filter((button) => (button as HTMLButtonElement).offsetParent !== null && !(button as HTMLButtonElement).disabled)
          .map((button) => (button.getAttribute("aria-label") ?? button.textContent).trim()));
        const kinds = new Set<string>();
        for (const name of names) {
          const kind = name.split(" ")[0] ?? "";
          if (!OPENS_DIALOG.test(name) || kinds.has(kind)) {
            continue;
          }
          kinds.add(kind);
          try {
            await page.locator("main").getByRole("button", { name, exact: true }).first().click({ timeout: 5000 });
          } catch {
            found.push(`${path}: "${name}" can't be clicked (covered or moving)`);
            continue;
          }
          const dialog = page.getByRole("dialog");
          if (!(await dialog.first().isVisible().catch(() => false))) {
            // It opened something in place (New theme opens the builder): back to the page for the next button.
            await page.goto(`${server.baseUrl}${path}`);
            await settle(page);
            continue;
          }
          {
            await settle(page);
            await check(`${path} → "${name}"`);
            await page.keyboard.press("Escape");
            const closed = await dialog.first().waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false);
            if (!closed) {
              found.push(`${path} → "${name}": Escape doesn't close the dialog`);
              break;
            }
          }
        }
        console.log(`${screen.name} ${path} checked`);
      }

      // Adding a widget, every step of it.
      await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
      await settle(page);
      await page.locator("main").getByRole("button", { name: "Add a widget" }).click();
      const wizard = page.getByRole("dialog", { name: "Add a widget" });
      await settle(page);
      await check("Add a widget → Widget");
      await wizard.getByRole("button", { name: "Calendar: Ready" }).click();
      await wizard.getByLabel("Sonarr address").fill(sonarr.url);
      await expect(wizard.getByText("Uses your saved", { exact: false })).toBeVisible();
      await check("Add a widget → Connect");
      await wizard.getByRole("button", { name: "Next" }).click();
      await expect(wizard.getByLabel("Title")).toBeVisible();
      await wizard.getByText("More options").click();
      await check("Add a widget → Options");
      await wizard.getByRole("button", { name: "Next" }).click();
      await expect(wizard.getByLabel("Administrators sees it")).toBeVisible();
      await check("Add a widget → Who sees it");
      await wizard.getByRole("button", { name: "Add to Home" }).click();
      await expect(wizard.getByRole("button", { name: "Finish" })).toBeVisible();
      await settle(page);
      await check("Add a widget → What each sees");
      await wizard.getByRole("button", { name: "Skip" }).click();
      await check("Add a widget → Done");
      await wizard.getByRole("button", { name: "Close" }).click();

      // Settings links to no page this test skips.
      await page.goto(`${server.baseUrl}/settings/people/users`);
      const sections = await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link").evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).pathname));
      for (const section of sections) {
        await page.goto(`${server.baseUrl}${section}`);
        const pages = await page.getByRole("navigation", { name: "Pages in this section" }).getByRole("link").evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).pathname));
        for (const settingsPage of pages) {
          expect(visited, `PAGES is missing ${settingsPage}`).toContain(settingsPage);
        }
      }

      expect(found).toEqual([]);
    });
  });
}
