/**
 * Purpose: Browser test of the stage-2 account and admin screens.
 * Responsibilities: Enrol TOTP on the Security page and sign in with the code step; create a group and grant
 *                   it a permission on the Groups page; open the audit log.
 * Dependencies: @playwright/test, otplib, ./server-process
 */
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { generate } from "otplib";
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

test("an admin enrols TOTP, signs in with a code, and manages groups", async ({ page }) => {
  await page.goto(server.baseUrl);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();

  await page.getByRole("link", { name: "Security" }).click();
  await page.getByRole("button", { name: "Set up an authenticator app" }).click();
  await expect(page.getByLabel("Setup link (otpauth URI)")).toHaveValue(/^otpauth:\/\/totp\//);
  const secret = new URL(await page.getByLabel("Setup link (otpauth URI)").inputValue()).searchParams.get("secret") ?? "";
  await page.getByLabel("Code from your authenticator app").fill(await generate({ secret }));
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Save these recovery codes now.")).toBeVisible();
  await expect(page.getByText("Two-factor sign-in is on.")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Two-factor code" })).toBeVisible();
  // The confirmation used the current time step, so use the next one.
  await page.getByLabel("Code").fill(await generate({ secret, epoch: Math.floor(Date.now() / 1000) + 30 }));
  await page.getByRole("button", { name: "Verify" }).click();

  await page.getByRole("link", { name: "Groups" }).click();
  await page.getByLabel("Group key").fill("ops");
  await page.getByLabel("Group name").fill("Ops");
  await page.getByRole("button", { name: "Add group" }).click();
  const ops = page.getByRole("article", { name: "Group Ops" });
  // Checkboxes reflect the server: they change once the grant is saved and the list reloads.
  await ops.getByLabel("audit.read").click();
  await expect(ops.getByLabel("audit.read")).toBeChecked();
  await ops.getByLabel("Add parent to Ops").selectOption({ label: "Guest" });
  await ops.getByRole("button", { name: "Add" }).first().click();
  await expect(ops.getByRole("button", { name: "Remove parent Guest" })).toBeVisible();

  await page.getByRole("link", { name: "Audit log" }).click();
  await expect(page.getByRole("cell", { name: "groups.grant" })).toBeVisible();
});

test("a failed single sign-on shows an error on the sign-in page", async ({ page }) => {
  await page.goto(`${server.baseUrl}/?signin_error=unauthenticated`);
  await expect(page.getByRole("alert")).toContainText("expired or was started in another browser");
  expect(new URL(page.url()).search).toBe("");
});
