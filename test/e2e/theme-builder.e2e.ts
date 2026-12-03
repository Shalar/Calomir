/**
 * Purpose: Browser tests of the theme builder in Settings → Appearance → Themes.
 * Responsibilities: An admin starts a new theme, changes a colour and sees the preview follow, makes text unreadable
 *                   and sees the problem next to both colours, installs the theme and uses it; Edit a copy starts
 *                   from the chosen theme.
 * Dependencies: @playwright/test, ./server-process
 */
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
let server: ServerProcess;
let admin: APIRequestContext;

test.describe.configure({ mode: "serial" });

async function signIn(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: ADMIN.username, exact: true })).toBeVisible();
  return page;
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
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
});

test("an admin builds a theme with a live preview and checks, then installs and uses it", async ({ browser }) => {
  const page = await signIn(browser);
  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  await page.getByRole("button", { name: "New theme" }).click();
  const builder = page.getByRole("region", { name: "Theme builder" });
  await expect(builder.getByLabel("Display name")).toHaveValue("My theme");
  await expect(builder.getByText("This theme passes every check.")).toBeVisible();

  // A new accent shows in the preview's button.
  const button = builder.locator('.builder-page[data-mode="dark"] .builder-page-button');
  await builder.getByLabel("Buttons and links", { exact: true }).fill("#0e7c86");
  await expect(button).toHaveCSS("background-color", "rgb(14, 124, 134)");

  // Unreadable hints show the problem on both colours, and block installing.
  await builder.getByLabel("Hints", { exact: true }).fill("#25223f");
  await expect(builder.getByText("Too little contrast with Cards and panels", { exact: false })).toBeVisible();
  await expect(builder.getByText("Too little contrast with Hints", { exact: false })).toBeVisible();
  await builder.getByLabel("Name", { exact: true }).fill("teal");
  await expect(builder.getByRole("button", { name: "Install" })).toBeDisabled();
  await page.screenshot({ path: "test-results/theme-builder.png", fullPage: true });
  await builder.getByLabel("Hints", { exact: true }).fill("#a09cc0");
  await expect(builder.getByText("This theme passes every check.")).toBeVisible();

  // The light mode is edited apart.
  await builder.getByText("Editing Light").click();
  await builder.getByLabel("Buttons and links", { exact: true }).fill("#0b5f66");
  await expect(builder.locator('.builder-page[data-mode="light"] .builder-page-button')).toHaveCSS("background-color", "rgb(11, 95, 102)");
  await expect(button).toHaveCSS("background-color", "rgb(14, 124, 134)");

  await builder.getByRole("button", { name: "Install" }).click();
  await expect(page.getByRole("row", { name: /My theme teal/ })).toBeVisible();
  const css = await (await admin.get("/api/themes/teal/css")).text();
  expect(css).toMatch(/--color-accent: rgb\(1[34]\.\d+ 12[34]\.\d+ 13[34]\.\d+\)|--color-accent: rgb\(14 124 134\)/);
  expect(css).toMatch(/--color-accent: rgb\(1[01](\.\d+)? 9[45](\.\d+)? 10[12](\.\d+)?\)/);
});

test("Edit a copy starts from the chosen theme and keeps its name apart", async ({ browser }) => {
  const page = await signIn(browser);
  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  await page.getByRole("button", { name: "Edit a copy of My theme" }).click();
  const builder = page.getByRole("region", { name: "Theme builder" });
  await expect(builder.getByLabel("Display name")).toHaveValue("My theme copy");
  await expect(builder.getByLabel("Name", { exact: true })).toHaveValue("teal-copy");
  await expect(builder.getByLabel("Buttons and links", { exact: true })).toHaveValue("#0e7c86");
  await builder.getByText("One look").click();
  await expect(builder.getByText("Editing Light")).toHaveCount(0);
  await builder.getByRole("button", { name: "Install" }).click();
  await expect(page.getByRole("row", { name: /My theme copy teal-copy/ })).toBeVisible();
  const values = (await (await admin.get("/api/admin/themes/teal-copy/values")).json()) as { modes: string[] };
  expect(values.modes).toEqual(["default"]);
  // Back returns to the list without installing; on a phone the builder doesn't scroll sideways.
  await page.getByRole("button", { name: "New theme" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("region", { name: "Theme builder" }).getByText("This theme passes every check.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/theme-builder-phone.png" });
  await page.getByRole("button", { name: "Back to themes" }).click();
  await expect(page.getByRole("button", { name: "New theme" })).toBeVisible();
});
