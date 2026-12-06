/**
 * Purpose: Browser tests of the theme builder in Settings → Appearance → Themes.
 * Responsibilities: An admin starts a new theme, changes a colour and sees the preview follow, makes text unreadable
 *                   and sees the problem next to both colours, installs the theme and uses it; Edit a copy starts
 *                   from the chosen theme; a gradient backdrop and a dark-only icon show in the preview, install as a
 *                   bundle, and the downloaded .zip installs again.
 * Dependencies: @playwright/test, ./server-process
 */
import { readFile } from "node:fs/promises";
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
let server: ServerProcess;
let admin: APIRequestContext;

test.describe.configure({ mode: "serial" });

async function signIn(browser: Browser): Promise<Page> {
  const page = await (await pinnedContext(browser, { viewport: { width: 1280, height: 900 } })).newPage();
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
  // Hints also fail on inputs and hovers (surface-strong), so the problem shows on more than one field.
  await expect(builder.getByText("Too little contrast with Hints", { exact: false }).first()).toBeVisible();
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

const ICON = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><circle cx='8' cy='8' r='7' fill='#e0b040'/></svg>";

test("a gradient backdrop and a dark-only icon preview, install as a bundle and download as a .zip", async ({ browser }) => {
  const page = await signIn(browser);
  await page.goto(`${server.baseUrl}/settings/appearance/themes`);
  await page.getByRole("button", { name: "New theme" }).click();
  const builder = page.getByRole("region", { name: "Theme builder" });
  await expect(builder.getByText("This theme passes every check.")).toBeVisible();
  await builder.getByLabel("Name", { exact: true }).fill("dusk");

  // A gradient from the background to its own colour.
  await builder.getByRole("radio", { name: "Gradient" }).check();
  await builder.getByLabel("Colour of stop 2", { exact: true }).selectOption("");
  await builder.getByLabel("Own colour of stop 2").fill("#402060");
  await builder.getByRole("button", { name: "Add a stop" }).click();
  await expect(builder.getByLabel("Colour of stop 3", { exact: true })).toBeVisible();
  await builder.getByRole("button", { name: "Remove stop 3" }).click();
  await expect(builder.getByLabel("Colour of stop 3", { exact: true })).toHaveCount(0);
  const darkPage = builder.locator('.builder-page[data-mode="dark"]');
  await expect(darkPage).toHaveCSS("background-image", /linear-gradient.*rgb\(64, 32, 96\)/);

  // An icon for dark mode only, shown in the preview through a blob URL.
  const icon = builder.locator(".builder-image").filter({ hasText: "Theme icon" });
  await icon.getByRole("combobox").selectOption("own");
  await expect(icon.getByText("Choose an image file.")).toBeVisible();
  await icon.locator('input[type="file"]').setInputFiles({ name: "moon.svg", mimeType: "image/svg+xml", buffer: Buffer.from(ICON) });
  await expect(icon.getByRole("img", { name: "The chosen image" })).toBeVisible();
  await expect(darkPage.locator(".builder-page-icon")).toHaveCSS("background-image", /^url\("blob:/);
  await expect(builder.locator('.builder-page[data-mode="light"] .builder-page-icon')).toHaveCSS("background-image", "none");
  await icon.locator('input[type="file"]').setInputFiles({ name: "moon.jpg", mimeType: "image/jpeg", buffer: Buffer.from("x") });
  await expect(icon.getByText("An icon must be an SVG, PNG or WebP image.")).toBeVisible();
  await expect(builder.getByText("This theme passes every check.")).toBeVisible();

  const downloading = page.waitForEvent("download");
  await builder.getByRole("button", { name: "Download as .zip" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("dusk.theme.zip");
  const zip = await readFile(await download.path());

  await builder.getByRole("button", { name: "Install" }).click();
  await expect(page.getByRole("row", { name: /My theme dusk/ })).toBeVisible();
  const themes = (await (await admin.get("/api/appearance")).json()) as { themes: { name: string; icons: Record<string, string | null> }[] };
  const dusk = themes.themes.find((theme) => theme.name === "dusk");
  expect(dusk?.icons["dark"]).toMatch(/\/api\/themes\/images\/theme-dusk-icon-dark$/);
  expect(dusk?.icons["light"]).toBeNull();
  expect((await admin.get(dusk?.icons["dark"] ?? "/missing")).status()).toBe(200);
  expect(await (await admin.get("/api/themes/dusk/css")).text()).toMatch(/linear-gradient/);

  // The download installs again as it is.
  const again = await admin.post("/api/admin/themes/bundle", { data: { name: "dusk-again", data: zip.toString("base64") } });
  expect(again.status(), await again.text()).toBe(201);
  expect(((await again.json()) as { ok: boolean }).ok).toBe(true);

  // A copy brings the theme's own images along.
  await page.goto(`${server.baseUrl}/settings/appearance/themes?builder=dusk`);
  const copy = page.getByRole("region", { name: "Theme builder" });
  await expect(copy.getByLabel("Name", { exact: true })).toHaveValue("dusk-copy");
  await expect(copy.locator(".builder-image").filter({ hasText: "Theme icon" }).getByRole("img", { name: "The chosen image" })).toBeVisible();
  await expect(copy.getByText("This theme passes every check.")).toBeVisible();
});

