/**
 * Purpose: Browser tests that menus and lists stay where people can use them, on a desktop, a tablet and a phone: a
 *          row's More menu always opens fully on screen (rows near the bottom, at the left, scrolled), and the groups
 *          list only stays in view beside the details, never with the details scrolling under it. The header's
 *          account menu opens fully on screen too, a tapped control gets no browser tap flash over the theme,
 *          and the browser knows the page is dark, so nothing it paints itself flashes white.
 * Dependencies: @playwright/test, ./server-process, ./pinned-navigation
 */
import { devices, expect, request as playwrightRequest, test, type Browser, type Page } from "@playwright/test";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const USERS = Array.from({ length: 12 }, (_, index) => `person${String(index + 1).padStart(2, "0")}`);
let server: ServerProcess;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  const admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  // Enough people that the list scrolls, and groups whose details are long.
  for (const username of USERS) {
    expect((await admin.post("/api/admin/users", { data: { username, password: "a long enough password here" } })).status()).toBe(201);
  }
  for (const key of ["family", "friends", "guests2", "kids"]) {
    expect((await admin.post("/api/admin/groups", { data: { key, name: key } })).status()).toBe(201);
  }
  await admin.dispose();
});

test.afterAll(async () => {
  await server.stop();
});

async function signIn(browser: Browser, options: Parameters<Browser["newContext"]>[0]): Promise<Page> {
  const page = await (await pinnedContext(browser, options)).newPage();
  await page.goto(`${server.baseUrl}/signin`);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Welcome, admin" })).toBeVisible();
  return page;
}

const SCREENS = [
  { name: "desktop", profile: { viewport: { width: 1280, height: 800 } } },
  { name: "tablet", profile: { viewport: devices["iPad Mini"].viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 } },
  { name: "phone", profile: { viewport: devices["Pixel 7"].viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 1 } },
] as const;

for (const screen of SCREENS) {
  test(`a user's More menu opens fully on screen, from every row, on a ${screen.name}`, async ({ browser }) => {
    const page = await signIn(browser, screen.profile);
    await page.goto(`${server.baseUrl}/settings/people/users`);
    const viewport = page.viewportSize() ?? { width: 0, height: 0 };
    for (const username of USERS) {
      const more = page.getByRole("button", { name: `More for ${username}` });
      await more.scrollIntoViewIfNeeded();
      await more.click();
      const menu = page.getByRole("menu", { name: `More for ${username}` });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem").first()).toBeFocused();
      const box = await menu.boundingBox();
      expect(box, username).not.toBeNull();
      if (box !== null) {
        expect(box.x, `${username}: left edge`).toBeGreaterThanOrEqual(0);
        expect(box.y, `${username}: top edge`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${username}: right edge`).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height, `${username}: bottom edge`).toBeLessThanOrEqual(viewport.height);
      }
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
  });

  test(`the account menu opens fully on screen, on a ${screen.name}`, async ({ browser }) => {
    const page = await signIn(browser, screen.profile);
    await page.locator(".account-button").click();
    const menu = page.locator(".account-menu");
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    const viewport = page.viewportSize() ?? { width: 0, height: 0 };
    expect(box).not.toBeNull();
    if (box !== null) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
  });

  test(`a tapped tab gets no browser tap flash and the page is marked dark, on a ${screen.name}`, async ({ browser }) => {
    const page = await signIn(browser, screen.profile);
    await page.goto(`${server.baseUrl}/settings/widgets/installation`);
    const tab = page.getByRole("navigation", { name: "Pages in this section" }).getByRole("link", { name: "Secrets" });
    await expect(tab).toBeVisible();
    expect(await tab.evaluate((element) => getComputedStyle(element).getPropertyValue("-webkit-tap-highlight-color"))).toBe("rgba(0, 0, 0, 0)");
    // The browser knows the page is dark, so anything it paints itself (an undrawn part of the page) isn't white.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe("dark");
  });

  test(`the groups list only stays in view beside the details, on a ${screen.name}`, async ({ browser }) => {
    const page = await signIn(browser, screen.profile);
    await page.goto(`${server.baseUrl}/settings/people/groups`);
    const list = page.locator(".group-list");
    await expect(list).toBeVisible();
    const position = await list.evaluate((element) => getComputedStyle(element).position);
    const sideBySide = (page.viewportSize()?.width ?? 0) > 760;
    expect(position).toBe(sideBySide ? "sticky" : "static");
  });
}
