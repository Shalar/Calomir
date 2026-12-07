/**
 * Purpose: Browser test of the account and admin screens.
 * Responsibilities: Enrol TOTP on the Security page (account menu) and sign in with the code step; create a
 *                   group and grant it a permission under Settings → Users & Groups → Groups; open the audit log
 *                   under System.
 * Dependencies: @playwright/test, otplib, ./server-process
 */
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { generate } from "otplib";
import { pinNavigation } from "./pinned-navigation.js";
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

test.beforeEach(async ({ context }) => {
  await pinNavigation(context);
});

test("an admin enrols TOTP, signs in with a code, and manages groups", async ({ page }) => {
  await page.goto(server.baseUrl);
  // The form's button is the only "Sign in" control on the sign-in page.
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Sign in" }).click();

  await page.getByRole("button", { name: "admin", exact: true }).click();
  await page.getByRole("menuitem", { name: "Account" }).click();
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  await page.getByRole("navigation", { name: "Account sections" }).getByRole("link", { name: "Security" }).click();
  await expect(page).toHaveURL(/\/account\/security$/);
  await page.getByRole("button", { name: "Set up an authenticator app" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  await page.getByText("Can't scan it? Show the secret").click();
  await expect(page.getByLabel("Setup link (otpauth URI)")).toHaveValue(/^otpauth:\/\/totp\//);
  const secret = new URL(await page.getByLabel("Setup link (otpauth URI)").inputValue()).searchParams.get("secret") ?? "";
  await page.getByLabel("Code from your authenticator app").fill(await generate({ secret }));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Save these recovery codes now.")).toBeVisible();
  await expect(page.getByText("Two-factor sign-in is on.")).toBeVisible();

  await page.getByRole("button", { name: "admin", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Two-factor code" })).toBeVisible();
  // The confirmation used the current time step, so use the next one.
  await page.getByLabel("Code").fill(await generate({ secret, epoch: Math.floor(Date.now() / 1000) + 30 }));
  await page.getByRole("button", { name: "Verify" }).click();

  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings\/people\/users$/);
  await page.getByRole("navigation", { name: "Pages in this section" }).getByRole("link", { name: "Groups" }).click();
  for (const name of ["Staff", "Ops"]) {
    await page.getByRole("button", { name: "New group" }).click();
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Create group" }).click();
    await expect(page.getByRole("heading", { name, level: 2 })).toBeVisible();
  }
  // Ops is selected after creating it. Checkboxes reflect the server: they change once the grant is saved.
  const permissions = page.getByRole("region", { name: "Permissions" });
  await permissions.getByLabel("Read the audit log").click();
  await expect(permissions.getByLabel("Read the audit log")).toBeChecked();
  const inheritance = page.getByRole("region", { name: "Inheritance" });
  await inheritance.getByLabel("Add a group for Ops to inherit from").selectOption({ label: "Staff" });
  await inheritance.getByRole("button", { name: "Add" }).click();
  await expect(inheritance.getByRole("button", { name: "Stop inheriting from Staff" })).toBeVisible();
  await inheritance.getByRole("button", { name: "Staff", exact: true }).click();
  await expect(page.getByRole("region", { name: "Inheritance" }).getByRole("button", { name: "Ops", exact: true })).toBeVisible();

  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "System" }).click();
  await page.getByRole("navigation", { name: "Pages in this section" }).getByRole("link", { name: "Audit log" }).click();
  // In plain words, not the recorded code.
  await expect(page.getByRole("cell", { name: "Granted a permission" }).first()).toBeVisible();
});

test("signed-out visitors opening Settings get the sign-in form, without a second Sign in link", async ({ page }) => {
  await page.goto(`${server.baseUrl}/settings/groups`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);
});

test("a failed single sign-on shows an error on the sign-in page", async ({ page }) => {
  await page.goto(`${server.baseUrl}/?signin_error=unauthenticated`);
  await expect(page.getByRole("alert")).toContainText("expired or was started in another browser");
  expect(new URL(page.url()).search).toBe("");
});
