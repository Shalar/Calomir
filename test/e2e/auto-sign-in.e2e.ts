/**
 * Purpose: Browser test of automatic sign-in and signing out of the provider, with the in-process fake IdP.
 * Responsibilities: An admin moves a provider above Local accounts (keyboard drag); a fresh browser that's signed in
 *                   at the provider opens Calomir signed in, with no clicks; one that isn't gets the sign-in page in
 *                   the new order, with no error; /signin?local always shows the full sign-in page and lets a local
 *                   account in, without touching the provider (in single-sign-on-only mode, administrators only);
 *                   signing out signs out of the provider too and doesn't
 *                   sign the browser straight back in.
 * Dependencies: @playwright/test, ../support/fake-idp, ./server-process
 */
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { FakeIdp, type FakeIdpUser } from "../support/fake-idp.js";
import { pinnedContext } from "./pinned-navigation.js";
import { ServerProcess } from "./server-process.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
let server: ServerProcess;
let admin: APIRequestContext;
let idp: FakeIdp;
let alice: FakeIdpUser;
let boss: FakeIdpUser;

async function freshPage(browser: Browser): Promise<Page> {
  return (await pinnedContext(browser, { viewport: { width: 1280, height: 900 } })).newPage();
}

test.beforeAll(async () => {
  idp = await FakeIdp.start();
  alice = idp.addUser({ sub: "sub-alice", preferredUsername: "alice", groups: [] });
  boss = idp.addUser({ sub: "sub-boss", preferredUsername: "boss", groups: ["idp-admins"] });
  server = await ServerProcess.start();
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": server.setupToken() ?? "" } });
  const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
  expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
  expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
  await setup.dispose();
  admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
  expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
  const provider = await admin.post("/api/admin/oidc-providers", { data: { slug: "fake", displayName: "Fake IdP", issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureHttp: true } });
  expect(provider.status()).toBe(201);
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  const providerId = ((await provider.json()) as { id: string }).id;
  expect((await admin.put(`/api/admin/oidc-providers/${providerId}/mappings`, { data: { mappings: [{ externalGroup: "idp-admins", groupId: administrators }] } })).status()).toBe(204);
  expect((await admin.put("/api/admin/identity-mode", { data: { mode: "combined" } })).status()).toBe(204);
});

test.afterAll(async () => {
  await admin.dispose();
  await server.stop();
  await idp.stop();
});

test("an admin puts a provider above Local accounts in the sign-in order", async ({ browser }) => {
  const page = await freshPage(browser);
  await page.goto(`${server.baseUrl}/signin?local`);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "admin", exact: true })).toBeVisible();
  await page.goto(`${server.baseUrl}/settings/system/single-sign-on`);
  const list = page.getByRole("list", { name: "Sign-in methods" });
  await expect(list.getByRole("listitem")).toHaveText([/Local accounts/, /Fake IdP/]);
  await list.getByRole("button", { name: "Drag Fake IdP" }).focus();
  for (const key of ["Space", "ArrowUp", "Space"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(250);
  }
  await expect(list.getByRole("listitem").first()).toHaveAccessibleName("Fake IdP");
  await expect(list.getByRole("listitem").first()).toContainText("tried automatically");
  await expect.poll(async () => ((await (await admin.get("/api/auth/options")).json()) as { automatic: boolean }).automatic).toBe(true);
});

test("someone signed in at the provider opens Calomir signed in, with no clicks", async ({ browser }) => {
  idp.currentUser = alice;
  const page = await freshPage(browser);
  await page.goto(server.baseUrl);
  await expect(page.getByRole("button", { name: "alice", exact: true })).toBeVisible();
  await expect(page).toHaveURL(`${server.baseUrl}/`);
});

test("someone not signed in at the provider gets the sign-in page in the chosen order, with no error", async ({ browser }) => {
  idp.currentUser = undefined;
  const page = await freshPage(browser);
  await page.goto(`${server.baseUrl}/settings`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // The provider is above Local accounts, so its button comes before the local form.
  const provider = await page.getByRole("link", { name: "Sign in with Fake IdP" }).boundingBox();
  const username = await page.getByLabel("Username").boundingBox();
  expect((provider?.y ?? 0) < (username?.y ?? 0)).toBe(true);
});

test("/signin?local always shows the full sign-in page, even while automatic sign-in would succeed", async ({ browser }) => {
  // A provider is above Local accounts and the person is signed in there: anywhere else, they'd be signed in automatically.
  expect(((await (await admin.get("/api/auth/options")).json()) as { automatic: boolean }).automatic).toBe(true);
  idp.currentUser = alice;
  const page = await freshPage(browser);
  const visitedProvider: string[] = [];
  page.on("request", (request) => { if (request.url().startsWith(idp.issuer)) { visitedProvider.push(request.url()); } });
  await page.goto(`${server.baseUrl}/signin?local`);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expect(page.getByLabel("Username")).toBeVisible();
  await page.waitForTimeout(1000);
  expect(new URL(page.url()).pathname).toBe("/signin");
  expect(visitedProvider).toEqual([]);
  await expect(page.getByRole("button", { name: "alice", exact: true })).toHaveCount(0);
  // Reloading it doesn't change that, and a local account signs in there.
  await page.reload();
  await expect(page.getByLabel("Username")).toBeVisible();
  expect(visitedProvider).toEqual([]);
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "admin", exact: true })).toBeVisible();
  expect(visitedProvider).toEqual([]);
});

test("signing out also signs out of the provider, and doesn't sign straight back in", async ({ browser }) => {
  idp.currentUser = alice;
  const page = await freshPage(browser);
  await page.goto(server.baseUrl);
  await expect(page.getByRole("button", { name: "alice", exact: true })).toBeVisible();
  const before = idp.endSessions.length;
  await page.getByRole("button", { name: "alice", exact: true }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await expect(page.getByText("You're signed out.")).toBeVisible();
  expect(idp.endSessions.length).toBe(before + 1);
  expect(idp.endSessions.at(-1)?.get("id_token_hint")).toMatch(/^eyJ/);
  expect(idp.currentUser).toBeUndefined();
  // Even if the provider still had a session, this browser isn't sent round again.
  idp.currentUser = alice;
  await page.goto(server.baseUrl);
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("in single-sign-on-only mode, /signin?local still lets an administrator in with a local password", async ({ browser }) => {
  // Switching to single sign-on only needs an administrator signed in through the provider.
  idp.currentUser = boss;
  const ssoAdmin = await freshPage(browser);
  await ssoAdmin.goto(`${server.baseUrl}/api/auth/oidc/fake/start?returnTo=/`);
  await expect(ssoAdmin.getByRole("button", { name: "boss", exact: true })).toBeVisible();
  expect((await ssoAdmin.request.put(`${server.baseUrl}/api/admin/identity-mode`, { data: { mode: "idp" } })).status()).toBe(204);
  try {
    idp.currentUser = alice;
    const page = await freshPage(browser);
    const visitedProvider: string[] = [];
    page.on("request", (request) => { if (request.url().startsWith(idp.issuer)) { visitedProvider.push(request.url()); } });
    await page.goto(`${server.baseUrl}/signin?local`);
    await expect(page.getByText("only administrators can sign in with a local password here")).toBeVisible();
    await page.getByLabel("Username").fill(ADMIN.username);
    await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("button", { name: "admin", exact: true })).toBeVisible();
    expect(visitedProvider).toEqual([]);
  } finally {
    expect((await ssoAdmin.request.put(`${server.baseUrl}/api/admin/identity-mode`, { data: { mode: "combined" } })).status()).toBe(204);
  }
});
