/**
 * Purpose: Browser test of the desktop sidebar: hovering overlays the page, pinning makes room for it.
 * Responsibilities: While hovered, the sidebar widens on top of the header bar and canvas, which keep their
 *                   position and width; pinned, the header and canvas move over; unpinned, they move back. A dialog
 *                   open in Settings stays under the sidebar when it widens.
 * Dependencies: @playwright/test, ./server-process
 */
import { expect, request as playwrightRequest, test, type Page } from "@playwright/test";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
let server: ServerProcess;

test.beforeAll(async () => {
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
});

test.afterAll(async () => {
  await server.stop();
});

async function box(page: Page, selector: string): Promise<{ x: number; width: number }> {
  const found = await page.locator(selector).boundingBox();
  return { x: Math.round(found?.x ?? -1), width: Math.round(found?.width ?? -1) };
}

test("hovering the sidebar overlays the header and canvas; pinning moves them", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "admin", exact: true })).toBeVisible();
  await page.mouse.move(900, 400);

  // The phone drawer button only exists at phone widths.
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeHidden();
  const header = await box(page, ".headerbar");
  const canvas = await box(page, ".canvas");
  expect(header.x).toBe(64);
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(64);

  await page.getByRole("navigation", { name: "Navigation" }).hover();
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(260);
  expect(await box(page, ".headerbar")).toEqual(header);
  expect(await box(page, ".canvas")).toEqual(canvas);
  // The sidebar is on top: the point over the header's left part belongs to the sidebar.
  expect(await page.evaluate(() => document.elementFromPoint(200, 300)?.closest(".sidebar") !== null)).toBe(true);

  await page.mouse.move(900, 400);
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(64);

  // Choosing an entry folds the overlay away, even with the pointer still over the sidebar.
  await page.getByRole("navigation", { name: "Navigation" }).hover();
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(260);
  await page.getByRole("navigation", { name: "Navigation" }).getByRole("link", { name: "Home" }).click();
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(64);
  await page.mouse.move(900, 400);

  await page.getByRole("button", { name: "Pin navigation" }).click();
  await page.mouse.move(900, 400);
  await expect.poll(async () => (await box(page, ".headerbar")).x).toBe(260);
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(260);
  expect((await box(page, ".headerbar")).width).toBe(1280 - 260);

  await page.reload();
  await expect.poll(async () => (await box(page, ".headerbar")).x).toBe(260);
  await page.getByRole("button", { name: "Unpin navigation" }).click();
  await page.mouse.move(900, 400);
  await expect.poll(async () => (await box(page, ".headerbar")).x).toBe(64);
});

test("a Settings dialog's backdrop stays under the sidebar when it widens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "admin", exact: true })).toBeVisible();
  await page.goto(`${server.baseUrl}/settings/widgets/configuration`);
  await page.getByRole("button", { name: "Add a widget" }).click();
  await expect(page.getByRole("dialog", { name: "Add a widget" })).toBeVisible();

  await page.getByRole("navigation", { name: "Navigation" }).hover();
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(260);
  // Over the canvas, where the backdrop is, the widened sidebar is on top.
  expect(await page.evaluate(() => document.elementFromPoint(200, 400)?.closest(".sidebar") !== null)).toBe(true);
  await page.mouse.move(900, 400);
  await expect.poll(async () => (await box(page, ".sidebar")).width).toBe(64);
  await expect(page.getByRole("dialog", { name: "Add a widget" })).toBeVisible();
});
