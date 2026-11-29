/**
 * Purpose: Browser test of the first-run setup wizard: token, database fields and verification, the password
 *          policy, the first admin, two-factor setup, Back/Next keeping entries, review, then sign-in.
 * Dependencies: @playwright/test, ./server-process
 */
import { expect, test } from "@playwright/test";
import { generate } from "otplib";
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

test("a missing built file is a 404, not the page", async ({ request }) => {
  expect((await request.get(`${server.baseUrl}/assets/index-gone.js`)).status()).toBe(404);
  expect((await request.get(`${server.baseUrl}/some/page`)).status()).toBe(200);
});

test("an operator goes through the setup wizard, back and forth, and signs in with two-factor", async ({ page }) => {
  const token = server.setupToken();
  expect(token, server.logs()).toBeDefined();
  const next = page.getByRole("button", { name: "Next" });
  const back = page.getByRole("button", { name: "Back" });

  await page.goto(server.baseUrl);
  await page.getByLabel("Setup token").fill("not-the-token");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("isn't valid");
  await page.getByLabel("Setup token").fill(token ?? "");
  await page.getByRole("button", { name: "Continue" }).click();

  // Database: SQLite is preselected and must be tested before Next.
  await expect(page.getByRole("heading", { name: "Database" })).toBeVisible();
  await expect(page.getByLabel("Database file")).toHaveValue(/calomir\.db$/);
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: "Test connection" }).click();
  await expect(page.getByRole("list", { name: "Verification results" }).getByRole("listitem")).toHaveCount(5);
  await expect(next).toBeEnabled();

  // Server fields build the URL, with the password hidden; switching back keeps the tested SQLite choice.
  await page.getByLabel("PostgreSQL").check();
  await expect(page.getByLabel("Host")).toHaveValue("localhost");
  await expect(page.getByLabel("Port")).toHaveValue("5432");
  await page.getByLabel("Username").fill("cal@mir");
  await page.getByLabel("Password", { exact: true }).fill("s3cret/pw");
  await expect(page.locator(".url-preview")).toHaveText("postgres://cal%40mir:••••••@localhost:5432/calomir");
  await expect(next).toBeDisabled();
  await page.getByLabel("SQLite").check();
  await expect(next).toBeEnabled();
  await next.click();

  // Password policy: the NIST-based default, with two-factor required on top.
  await expect(page.getByRole("heading", { name: "Password policy" })).toBeVisible();
  await expect(page.getByLabel("Minimum length")).toHaveValue("15");
  await page.getByLabel("Require two-factor sign-in (authenticator app)").check();
  await next.click();

  // Administrator: the password has to meet that policy.
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("correct horse");
  await page.getByLabel("Confirm password").fill("correct horse");
  await expect(page.getByRole("list", { name: "Password requirements" })).toContainText("15");
  await expect(next).toBeDisabled();

  // Back and Next keep what was entered.
  await back.click();
  await expect(page.getByLabel("Require two-factor sign-in (authenticator app)")).toBeChecked();
  await back.click();
  await expect(page.getByLabel("SQLite")).toBeChecked();
  await next.click();
  await next.click();
  await expect(page.getByLabel("Username")).toHaveValue("admin");
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await page.getByLabel("Confirm password").fill("correct horse battery staple");
  await expect(next).toBeEnabled();

  // An email is optional, but must be a real address if given.
  await page.getByLabel("Email (optional)").fill("admin@localhost");
  await expect(page.getByText("Enter a valid email address")).toBeVisible();
  await expect(next).toBeDisabled();
  await page.getByLabel("Email (optional)").fill("admin@example.com");
  await expect(page.getByText("Enter a valid email address")).toBeHidden();
  await expect(next).toBeEnabled();
  await next.click();

  // Two-factor: required by the policy, so Next waits for a confirmed code.
  await expect(page.getByText("requires two-factor sign-in")).toBeVisible();
  await expect(next).toBeDisabled();
  await page.getByRole("button", { name: "Show the QR code" }).click();
  await page.getByText("Can't scan it? Show the secret").click();
  const secret = (await page.locator(".mfa-manual code").textContent()) ?? "";
  await page.getByLabel("Code from your authenticator app").fill("000000");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("alert")).toContainText("isn't right");
  await page.getByLabel("Code from your authenticator app").fill(await generate({ secret }));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Your authenticator app is confirmed")).toBeVisible();
  await next.click();

  // Review, then save everything at once.
  await expect(page.getByRole("heading", { name: "Review" })).toBeVisible();
  await expect(page.locator("dl.review")).toContainText("At least 15 characters");
  await page.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.getByRole("heading", { name: "Setup complete" })).toBeVisible();
  await expect(page.locator(".codes li")).toHaveCount(8);
  await page.getByRole("button", { name: /continue to sign in/ }).click();

  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Username").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Code").fill(await generate({ secret, epoch: Math.floor(Date.now() / 1000) + 30 }));
  await page.getByRole("button", { name: "Verify" }).click();
  await expect(page.getByRole("button", { name: "admin", exact: true })).toBeVisible();

  const setupAfter = await page.request.get(`${server.baseUrl}/api/setup/status`, { headers: { "x-setup-token": token ?? "" } });
  expect(setupAfter.status()).toBe(404);
});
