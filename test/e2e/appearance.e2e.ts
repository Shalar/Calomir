/**
 * Purpose: Browser tests of themes and branding.
 * Responsibilities: An admin checks, previews and installs a theme file and renames the instance in Settings →
 *                   Appearance; a user switches theme and mode from the account menu and the page follows at once;
 *                   after a reload the server has already rendered their choice; "Follow my device" follows the
 *                   browser's colour scheme; a theme bundle's tiled backdrop shows behind the page, and its icon is the
 *                   header logo, a different file in dark and light mode.
 * Dependencies: @playwright/test, fflate, ./server-process, examples/themes/harbor.theme.json
 */
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const VIEWER = { username: "viewer", password: "staple horse battery" };
let server: ServerProcess;
let admin: APIRequestContext;

// Later tests use the theme the first one installs.
test.describe.configure({ mode: "serial" });

async function signIn(browser: Browser, user: { username: string; password: string }, colorScheme: "dark" | "light" = "dark"): Promise<Page> {
  const page = await (await pinnedContext(browser, { colorScheme })).newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(user.username);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: user.username, exact: true })).toBeVisible();
  return page;
}

/** The page background's red, green and blue, rounded (the engine writes fractional channels). */
const background = (page: Page): Promise<string> => page.evaluate(() => {
  const channels = /rgba?\(([^)]+)\)/.exec(getComputedStyle(document.documentElement).backgroundColor)?.[1] ?? "";
  return channels.split(/[\s,/]+/).slice(0, 3).map((channel) => String(Math.round(Number(channel)))).join(" ");
});

test.beforeAll(async () => {
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  expect((await admin.post("/api/admin/users", { data: VIEWER })).status()).toBe(201);
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
});

test("an admin installs a theme after a preview and renames the instance", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  const installer = page.getByRole("form", { name: "Install a theme" });
  await installer.getByLabel("Theme file").setInputFiles("examples/themes/harbor.theme.json");
  await expect(installer.getByLabel("Name")).toHaveValue("harbor");
  await installer.getByRole("button", { name: "Check" }).click();
  await expect(installer.getByText("Harbor passed every check (modes: dark, light).")).toBeVisible();
  await expect(installer.locator('[data-theme-preview="harbor"][data-mode="light"]')).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await installer.getByRole("button", { name: "Install" }).click();
  await expect(installer.getByText("Installed Harbor.", { exact: false })).toBeVisible();
  await expect(page.getByRole("row", { name: /Harbor harbor/ })).toBeVisible();

  await page.getByRole("navigation", { name: "Pages in this section" }).getByRole("link", { name: "Branding and defaults" }).click();
  const branding = page.getByRole("form", { name: "Branding and defaults" });
  await branding.getByLabel("Name").fill("Home Lab");
  await branding.getByRole("button", { name: "Save" }).click();
  await expect(branding.getByText("Saved.")).toBeVisible();
  await expect(page.locator(".headerbar-brand")).toHaveText("Home Lab");
  await expect(page).toHaveTitle("Home Lab");
});

test("a user switches theme and mode, and the server renders the choice on reload", async ({ browser }) => {
  const page = await signIn(browser, VIEWER);
  const calomirDark = await background(page);
  await page.getByRole("button", { name: VIEWER.username, exact: true }).click();
  await page.getByRole("menuitem", { name: "Account" }).click();
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Harbor" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "harbor");
  await expect.poll(() => background(page)).not.toBe(calomirDark);
  await page.getByRole("radio", { name: "Light" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "light");
  await expect.poll(() => background(page)).toBe("238 243 245");

  const response = await page.reload();
  expect(await response?.text()).toContain('data-theme="harbor" data-mode="light"');
  await expect(page.getByRole("radio", { name: "Harbor" })).toBeChecked();
  expect(await background(page)).toBe("238 243 245");
});

test("a theme whose stylesheet is still loading takes over only once it has arrived", async ({ browser }) => {
  const page = await signIn(browser, ADMIN);
  const before = await background(page);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/themes/harbor/css", async (route) => { await held; await route.continue(); });
  await page.getByRole("button", { name: ADMIN.username, exact: true }).click();
  await page.getByRole("menuitem", { name: "Account" }).click();
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Harbor" }).check();
  // Saved, but Harbor's CSS isn't here yet: the old theme keeps showing instead of a page with no theme.
  await expect(page.getByRole("radio", { name: "Harbor" })).toBeChecked();
  await page.waitForTimeout(300);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "calomir");
  expect(await background(page)).toBe(before);
  release();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "harbor");
  await expect.poll(() => background(page)).not.toBe(before);
  await expect(page.locator("link#calomir-theme-link")).toHaveCount(1);
});

test("a user switches to German without a reload, and the server renders it next time", async ({ browser }) => {
  const page = await signIn(browser, VIEWER);
  await page.goto(`${server.baseUrl}/account/profile`);
  await page.getByLabel("Language").selectOption("de");
  await expect(page.getByRole("status")).toHaveText("Gespeichert.");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await page.getByRole("button", { name: VIEWER.username, exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Konto" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Abmelden" })).toBeVisible();
  await page.keyboard.press("Escape");

  const response = await page.reload();
  expect(await response?.text()).toContain('<html lang="de"');
  await expect(page.getByRole("link", { name: "Darstellung" })).toBeVisible();
  await page.getByLabel("Sprache").selectOption("");
  await expect(page.getByRole("link", { name: "Appearance" })).toBeVisible();
});

test("Follow my device uses the browser's colour scheme", async ({ browser }) => {
  const page = await signIn(browser, VIEWER, "light");
  await page.goto(`${server.baseUrl}/account/appearance`);
  await page.getByRole("radio", { name: "Follow my device" }).check();
  await expect(page.locator("html")).toHaveAttribute("data-mode", "system");
  await expect.poll(() => background(page)).toBe("238 243 245");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => background(page)).toBe("15 28 36");
});

test("an admin installs a theme bundle and its tiled backdrop shows behind the page", async ({ browser }) => {
  const theme = JSON.parse(readFileSync("examples/themes/harbor.theme.json", "utf8")) as { name: string; sets: { base: { sources: Record<string, unknown>[] } } };
  theme.name = "Tiles";
  theme.sets.base.sources.push({
    backdrop: {
      image: { $type: "string", $value: "backdrop" },
      layout: { $type: "string", $value: "tile" },
      "tile-size": { $type: "dimension", $value: { value: 24, unit: "px" } },
    },
  });
  const backdrop = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="4" fill="#4fc3cf" fill-opacity="0.35"/></svg>';
  const file = join(mkdtempSync(join(tmpdir(), "calomir-bundle-")), "tiles.zip");
  writeFileSync(file, zipSync({ "theme.json": strToU8(JSON.stringify(theme)), "backdrop.svg": strToU8(backdrop) }));

  const page = await signIn(browser, ADMIN);
  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  const installer = page.getByRole("form", { name: "Install a theme" });
  await installer.getByLabel("Theme file").setInputFiles(file);
  await expect(installer.getByLabel("Name")).toHaveValue("tiles");
  await expect(installer.getByText("Bundle: tiles.zip")).toBeVisible();
  await installer.getByRole("button", { name: "Check" }).click();
  await expect(installer.getByText("Tiles passed every check (modes: dark, light).")).toBeVisible();
  await installer.getByRole("button", { name: "Install" }).click();
  await expect(installer.getByText("Installed Tiles.", { exact: false })).toBeVisible();

  expect((await page.request.put(`${server.baseUrl}/api/me/appearance`, { data: { theme: "tiles", mode: "dark" } })).status()).toBe(200);
  await page.goto(`${server.baseUrl}/`);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "tiles");
  // The backdrop is a fixed layer of its own, under everything (styles.css, body::before).
  const style = await page.evaluate(() => { const css = getComputedStyle(document.body, "::before"); return { image: css.backgroundImage, repeat: css.backgroundRepeat }; });
  expect(style.image).toContain("/api/themes/images/theme-tiles-backdrop");
  expect(style.repeat).toContain("repeat");
  expect((await page.request.get(`${server.baseUrl}/api/themes/images/theme-tiles-backdrop`)).status()).toBe(200);
  await page.screenshot({ path: "test-results/theme-bundle-backdrop.png" });
});

test("a theme's own icons are the header logo, one per mode", async ({ browser }) => {
  const theme = JSON.parse(readFileSync("examples/themes/harbor.theme.json", "utf8")) as {
    name: string;
    sets: { base: { sources: Record<string, unknown>[] } };
    modifiers: { mode: { contexts: { light: { brand: Record<string, unknown> }[] } } };
  };
  theme.name = "Badge";
  theme.sets.base.sources.push({ brand: { icon: { $type: "string", $value: "icon-dark" } } });
  const light = theme.modifiers.mode.contexts.light[0];
  if (light !== undefined) {
    light.brand["icon"] = { $type: "string", $value: "icon-light" };
  }
  const icon = (fill: string): Uint8Array => strToU8(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" rx="6" fill="${fill}"/></svg>`);
  const data = Buffer.from(zipSync({ "theme.json": strToU8(JSON.stringify(theme)), "icon-dark.svg": icon("#4fc3cf"), "icon-light.svg": icon("#0e7c86") })).toString("base64");
  expect((await admin.post("/api/admin/themes/bundle", { data: { name: "badge", data } })).status()).toBe(201);

  const page = await signIn(browser, VIEWER);
  await page.goto(`${server.baseUrl}/account/appearance`);
  await page.getByRole("radio", { name: "Badge" }).check();
  await page.getByRole("radio", { name: "Dark", exact: true }).check();
  const logo = page.locator(".headerbar .brand-logo");
  await expect(logo).toHaveAttribute("src", "/api/themes/images/theme-badge-icon-dark");
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("radio", { name: "Light", exact: true }).check();
  await expect(logo).toHaveAttribute("src", "/api/themes/images/theme-badge-icon-light");
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
});
