/**
 * Purpose: Browser test of first-run setup: token, SQLite verification, first admin, then sign-in.
 * Dependencies: @playwright/test, ./server-process
 */
import { expect, test } from "@playwright/test";
import { ServerProcess } from "./server-process.js";

let server: ServerProcess;

test.beforeAll(async () => {
  server = await ServerProcess.start();
});

test.afterAll(async () => {
  await server.stop();
});

test("the theme is applied on first paint, before any script runs", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "calomir");
  await expect(page.locator("html")).toHaveAttribute("data-mode", "dark");
  const background = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  expect(background).toBe("rgb(30, 27, 58)");
  await context.close();
});

test("an operator completes setup in the browser and signs in", async ({ page }) => {
  const token = server.setupToken();
  expect(token, server.logs()).toBeDefined();

  await page.goto(server.baseUrl);
  await page.getByLabel("Setup token").fill("not-the-token");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("isn't valid");

  await page.getByLabel("Setup token").fill(token ?? "");
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "Database" })).toBeVisible();
  await expect(page.getByLabel("Connection URL")).toHaveValue(/^sqlite:.*calomir\.db$/);
  await expect(page.getByRole("button", { name: "Save and continue" })).toBeDisabled();
  await page.getByRole("button", { name: "Verify" }).click();
  const results = page.getByRole("list", { name: "Verification results" });
  await expect(results.getByRole("listitem")).toHaveCount(5);
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page.getByRole("heading", { name: "First administrator" })).toBeVisible();
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password (at least 12 characters)").fill("short");
  await page.getByLabel("Confirm password").fill("short");
  await page.getByRole("button", { name: "Create administrator" }).click();
  await expect(page.getByRole("alert")).toContainText("Use at least 12 characters.");

  await page.getByLabel("Password (at least 12 characters)").fill("correct horse battery");
  await page.getByLabel("Confirm password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create administrator" }).click();

  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();

  const setupAfter = await page.request.get(`${server.baseUrl}/api/setup/status`, { headers: { "x-setup-token": token ?? "" } });
  expect(setupAfter.status()).toBe(404);
});
