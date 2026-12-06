/**
 * Purpose: Browser test of Calomir on a phone (Pixel 7 profile: small touch screen).
 * Responsibilities: Nothing scrolls sideways (sign-in, home, Account, Settings); the navigation is a drawer that
 *                   opens from the header, takes focus, and closes on its own X (focus returns to the menu button),
 *                   when an item is opened, on the backdrop and on Escape; menu
 *                   items open in frames; the account menu reaches Account, where the theme can be changed; Settings'
 *                   tables stack their rows and squeeze no column.
 * Dependencies: @playwright/test, node:http, ./server-process
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { devices, expect, request as playwrightRequest, test, type Page } from "@playwright/test";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
let server: ServerProcess;
let apps: Server;

test.use({ ...devices["Pixel 7"] });

/** True when neither the page nor the scrolling content area is wider than the screen. */
const fitsWidth = (page: Page): Promise<boolean> => page.evaluate(() => {
  const scrollers = [document.documentElement, ...document.querySelectorAll(".canvas-page")];
  return scrollers.every((element) => element.scrollWidth <= element.clientWidth + 1);
});

test.beforeAll(async () => {
  apps = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>Wiki</title><h1>Wiki</h1>");
  });
  await new Promise<void>((resolve) => apps.listen(0, "127.0.0.1", resolve));
  const appsBase = `http://127.0.0.1:${String((apps.address() as AddressInfo).port)}`;

  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  const admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  expect((await admin.post("/api/admin/menu/entries", { data: { kind: "item", label: "Wiki", url: `${appsBase}/wiki`, allowGroups: [administrators] } })).status()).toBe(201);
  await admin.dispose();
});

test.afterAll(async () => {
  await server.stop();
  await new Promise<void>((resolve) => apps.close(() => { resolve(); }));
});

test("a phone user signs in, uses the navigation drawer and their Account", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Navigation" });
  await page.goto(server.baseUrl);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(nav).not.toBeInViewport();
  expect(await fitsWidth(page)).toBe(true);

  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).tap();
  await expect(page.getByRole("heading", { name: "Welcome, admin" })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  await expect(page.getByRole("button", { name: "Pin navigation" })).toHaveCount(0);

  // The drawer opens from the header and closes on the backdrop and on Escape.
  await page.getByRole("button", { name: "Open navigation" }).tap();
  await expect(nav).toBeInViewport({ ratio: 1 });
  await expect(nav.getByText("Settings")).toBeVisible();
  const viewport = page.viewportSize() ?? { width: 412, height: 915 };
  await page.touchscreen.tap(viewport.width - 10, viewport.height / 2);
  await expect(nav).not.toBeInViewport();
  await page.getByRole("button", { name: "Open navigation" }).tap();
  await expect(nav).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(nav).not.toBeInViewport();

  // The drawer covers the header, so it has its own close button, which takes focus when it opens.
  await page.getByRole("button", { name: "Open navigation" }).tap();
  const closeNav = nav.getByRole("button", { name: "Close navigation" });
  await expect(closeNav).toBeFocused();
  await closeNav.tap();
  await expect(nav).not.toBeInViewport();
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();

  // Opening an item from the drawer shows its frame and closes the drawer.
  await page.getByRole("button", { name: "Open navigation" }).tap();
  await nav.getByRole("link", { name: "Wiki" }).tap();
  await expect(page).toHaveURL(/\/app\//);
  await expect(page.frameLocator("iframe").getByRole("heading", { name: "Wiki" })).toBeVisible();
  await expect(nav).not.toBeInViewport();
  await expect(page.getByRole("button", { name: "Close Wiki" })).toBeVisible();
  await page.getByRole("button", { name: "Close Wiki" }).tap();

  // The account menu leads to Account; changing the theme mode there applies at once.
  await page.getByRole("button", { name: "admin", exact: true }).tap();
  await page.getByRole("menuitem", { name: "Account" }).tap();
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Appearance" }).tap();
  await page.getByRole("radio", { name: "Light" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  expect(await fitsWidth(page)).toBe(true);

  // Settings pages fit too (wide tables scroll inside their own box).
  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  await expect(page.getByRole("heading", { name: "Installed themes" })).toBeVisible();
  expect(await fitsWidth(page)).toBe(true);
});

test("Settings' tables fit a phone: rows stack, and no column is squeezed to a letter a line", async ({ page }) => {
  await page.goto(`${server.baseUrl}/signin`);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "admin" })).toBeVisible();
  for (const path of ["/settings/appearance/themes", "/settings/system/audit-log", "/settings/people/users", "/settings/widgets/secrets", "/settings/widgets/installation", "/settings/system/repositories"]) {
    await page.goto(`${server.baseUrl}${path}`);
    await expect(page.locator(".page h1")).toBeVisible();
    // A table's own scroll area hid columns off its right edge (the themes table's dates and buttons).
    const wide = await page.evaluate(() => [...document.querySelectorAll(".table-wrap")].filter((wrap) => wrap.scrollWidth > wrap.clientWidth + 1).length);
    expect(wide, path).toBe(0);
    // Code in a cell was broken letter by letter ("calomir" down the page).
    const squeezed = await page.evaluate(() => [...document.querySelectorAll("td code")].filter((code) => {
      const box = code.getBoundingClientRect();
      return code.textContent.length >= 4 && box.height > 3 * (parseFloat(getComputedStyle(code).lineHeight) || 20) && box.width < 60;
    }).map((code) => code.textContent));
    expect(squeezed, path).toEqual([]);
    expect(await fitsWidth(page), path).toBe(true);
  }
  // A stacked row says what each value is, since the column headers are hidden.
  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  expect(await page.locator("td[data-label]").first().evaluate((cell) => getComputedStyle(cell, "::before").content)).toContain("Modes");
});
