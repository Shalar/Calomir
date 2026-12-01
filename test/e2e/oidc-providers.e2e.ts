/**
 * Purpose: Browser tests of OIDC sign-in against real Keycloak and Authentik (tagged @oidc).
 * Responsibilities: For each provider: first sign-in creates the user with mapped groups; group changes at
 *                   the IdP apply on revalidation; automatic (silent) sign-in with an existing provider session, and
 *                   signing out ending the provider session too; linking a local user by verified email (Keycloak links,
 *                   Authentik's default mapping never marks emails verified); IdP-only mode works; the recovery command restores admin
 *                   access while the IdP is down.
 * Dependencies: @playwright/test, ./server-process, ./idp-drivers, src/db (to force revalidation)
 * Notes: Needs `npm run oidc:up` first and is run by `npm run test:e2e:oidc`. The dashboard runs on the fixed
 *        port the IdPs' redirect URIs expect. Each provider gets its own fresh dashboard.
 */
import { execFileSync } from "node:child_process";
import { expect, request as playwrightRequest, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { DatabaseConnector } from "@diademwom/db";
import { DatabaseOpener } from "../../src/db/database-opener.js";
import { Session } from "../../src/db/entities/index.js";
import { AUTHENTIK, IDP_USERS, KEYCLOAK, composeService, waitUntilReady, type IdpDriver } from "./idp-drivers.js";
import { ServerProcess } from "./server-process.js";

const PORT = 18480;
const ADMIN = { username: "admin", password: "correct horse battery" };

interface SignedIn {
  readonly page: Page;
  readonly me: Me;
  me$(): Promise<Me>;
  close(): Promise<void>;
}

interface Me {
  readonly principal: { readonly kind: string; readonly username?: string; readonly sessionMethod?: string };
  readonly permissions: readonly string[];
}

for (const idp of [KEYCLOAK, AUTHENTIK]) {
  test.describe(`${idp.displayName} @oidc`, () => {
    test.describe.configure({ mode: "serial" });
    let server: ServerProcess;
    let databaseUrl: string;
    let admin: APIRequestContext;
    let providerId: string;

    test.beforeAll(async () => {
      await waitUntilReady(idp.readyUrl);
      server = await ServerProcess.start({}, PORT);
      databaseUrl = await completeSetup(server);
      admin = await playwrightRequest.newContext({ baseURL: server.baseUrl });
      expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
      providerId = await configureProvider(admin, idp);
    });

    test.afterAll(async () => {
      await admin.dispose();
      await server.stop();
    });

    test("first sign-in creates the user with groups from the claims", async ({ browser }) => {
      const alice = await signIn(browser, server, idp, IDP_USERS.alice);
      expect(alice.me.principal).toMatchObject({ kind: "user", username: "alice", sessionMethod: "oidc" });
      expect(alice.me.permissions).toEqual(["audit.read"]);
      await alice.close();
    });

    test("signs in automatically when already signed in at the provider, and signing out ends the provider session", async ({ browser }) => {
      // Put the provider above Local accounts, so it's tried automatically.
      expect((await admin.post("/api/admin/sign-in-order/move", { data: { id: providerId, afterId: null } })).status()).toBe(204);
      const forgetCalomir = async (context: BrowserContext): Promise<void> => {
        // Keep the provider's cookies (its session); drop only Calomir's session and its once-per-session marker.
        await context.clearCookies({ domain: new URL(server.baseUrl).hostname, name: "calomir_session" });
        await context.clearCookies({ domain: new URL(server.baseUrl).hostname, name: "calomir_auto_signin" });
      };
      const alice = await signIn(browser, server, idp, IDP_USERS.alice);
      const context = alice.page.context();
      await forgetCalomir(context);
      // A new tab (fresh session storage), with only the provider's session: signed in without any page or click.
      const again = await context.newPage();
      await again.goto(server.baseUrl);
      await expect(again.getByRole("button", { name: "Alice Ops", exact: true })).toBeVisible();
      expect(new URL(again.url()).origin).toBe(server.baseUrl);

      // Signing out also signs out of the provider, and comes back to Calomir.
      await again.getByRole("button", { name: "Alice Ops", exact: true }).click();
      await again.getByRole("menuitem", { name: "Sign out" }).click();
      await again.waitForURL((url) => url.origin === server.baseUrl && url.pathname === "/signin", { timeout: 15_000 });
      await expect(again.getByText("You're signed out.")).toBeVisible();

      // The provider session really ended: with Calomir forgotten again, automatic sign-in finds nobody.
      await forgetCalomir(context);
      const third = await context.newPage();
      await third.goto(server.baseUrl);
      await expect(third.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await expect(third.getByRole("alert")).toHaveCount(0);
      await alice.close();
      expect((await admin.post("/api/admin/sign-in-order/move", { data: { id: "local", afterId: null } })).status()).toBe(204);
    });

    test("group changes at the IdP apply on revalidation", async ({ browser }) => {
      const alice = await signIn(browser, server, idp, IDP_USERS.alice);
      try {
        await idp.setGroupMembership("alice", "calomir-ops", false);
        await forceRevalidation(databaseUrl);
        expect((await alice.me$()).permissions).toEqual([]);
        await idp.setGroupMembership("alice", "calomir-ops", true);
        await forceRevalidation(databaseUrl);
        expect((await alice.me$()).permissions).toEqual(["audit.read"]);
        expect((await alice.me$()).principal).toMatchObject({ username: "alice", sessionMethod: "oidc" });
      } finally {
        await idp.setGroupMembership("alice", "calomir-ops", true);
        await alice.close();
      }
    });

    test("links a local user by verified email when the provider allows it", async ({ browser }) => {
      const local = await admin.post("/api/admin/users", { data: { username: "chief", email: "Boss@example.test", password: "Quiet-kettle-orbit-42" } });
      expect(local.status(), await local.text()).toBe(201);
      const updated = await admin.put(`/api/admin/oidc-providers/${providerId}`, {
        data: { slug: idp.slug, displayName: idp.displayName, issuer: idp.issuer, clientId: idp.clientId, scopes: idp.scopes, allowInsecureHttp: true, linkByVerifiedEmail: true },
      });
      expect(updated.status(), await updated.text()).toBe(204);
      const boss = await signIn(browser, server, idp, IDP_USERS.boss);
      // Keycloak sends email_verified from the user's switch (on in the test realm); Authentik's default mapping sends false.
      expect(boss.me.principal).toMatchObject({ username: idp === KEYCLOAK ? "chief" : "boss", sessionMethod: "oidc" });
      expect(boss.me.permissions).toEqual(["system.admin"]);
      await boss.close();
    });

    test("IdP-only mode works, with local passwords left to administrators", async ({ browser }) => {
      const PLAIN = { username: "plain", password: "violet kettle orbit staple" };
      expect((await admin.post("/api/admin/users", { data: PLAIN })).status()).toBe(201);
      const boss = await signIn(browser, server, idp, IDP_USERS.boss);
      expect(boss.me.permissions).toEqual(["system.admin"]);
      const switched = await boss.page.request.put(`${server.baseUrl}/api/admin/identity-mode`, { data: { mode: "idp" } });
      expect(switched.status(), await switched.text()).toBe(204);
      expect((await admin.post("/api/auth/login", { data: PLAIN })).status()).toBe(403);
      expect((await admin.post("/api/auth/login", { data: ADMIN })).status()).toBe(200);
      const alice = await signIn(browser, server, idp, IDP_USERS.alice);
      expect(alice.me.principal).toMatchObject({ username: "alice" });
      await alice.close();
      await boss.close();
    });

    test("the recovery command restores access while the IdP is down", async ({ browser }) => {
      composeService("stop", idp.service);
      try {
        // Break-glass: with the provider down, an administrator still gets in with a local password at /signin?local.
        const glass = await browser.newContext();
        const glassPage = await glass.newPage();
        await glassPage.goto(`${server.baseUrl}/signin?local`);
        await glassPage.getByLabel("Username").fill(ADMIN.username);
        await glassPage.getByLabel("Password", { exact: true }).fill(ADMIN.password);
        await glassPage.getByRole("button", { name: "Sign in", exact: true }).click();
        await expect(glassPage.getByRole("button", { name: "admin", exact: true })).toBeVisible();
        await glass.close();
        const output = execFileSync(process.execPath, ["dist/server/cli.js", "recover", "--base-url", server.baseUrl], {
          env: { ...process.env, DATA_DIR: server.dataDir, PORT: String(PORT) },
          encoding: "utf8",
        });
        const link = /(http:\/\/\S+\/recover#\S+)/.exec(output)?.[1] ?? "";
        expect(link, output).not.toBe("");
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto(link);
        await expect(page.getByRole("button", { name: "admin", exact: true })).toBeVisible();
        const me = (await (await page.request.get(`${server.baseUrl}/api/me`)).json()) as Me;
        expect(me.principal).toMatchObject({ username: "admin", sessionMethod: "recovery" });
        const back = await page.request.put(`${server.baseUrl}/api/admin/identity-mode`, { data: { mode: "local" } });
        expect(back.status()).toBe(204);
        await context.close();
      } finally {
        composeService("start", idp.service);
        await waitUntilReady(idp.readyUrl);
      }
    });
  });
}

async function completeSetup(server: ServerProcess): Promise<string> {
  const token = server.setupToken() ?? "";
  const setup = await playwrightRequest.newContext({ baseURL: server.baseUrl, extraHTTPHeaders: { "x-setup-token": token } });
  try {
    const status = (await (await setup.get("/api/setup/status")).json()) as { defaultDatabaseUrl: string };
    expect((await setup.post("/api/setup/database", { data: { url: status.defaultDatabaseUrl } })).status()).toBe(200);
    expect((await setup.post("/api/setup/admin", { data: ADMIN })).status()).toBe(200);
    return status.defaultDatabaseUrl;
  } finally {
    await setup.dispose();
  }
}

async function configureProvider(admin: APIRequestContext, idp: IdpDriver): Promise<string> {
  const ops = (await (await admin.post("/api/admin/groups", { data: { key: "ops", name: "Ops" } })).json()) as { id: string };
  expect((await admin.put(`/api/admin/groups/${ops.id}/permissions/audit.read`, { data: {} })).status()).toBe(204);
  const groups = (await (await admin.get("/api/admin/groups")).json()) as { id: string; key: string }[];
  const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
  const created = await admin.post("/api/admin/oidc-providers", {
    data: {
      slug: idp.slug, displayName: idp.displayName, issuer: idp.issuer, clientId: idp.clientId,
      clientSecret: idp.clientSecret, scopes: idp.scopes, allowInsecureHttp: true,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const providerId = ((await created.json()) as { id: string }).id;
  const mapped = await admin.put(`/api/admin/oidc-providers/${providerId}/mappings`, {
    data: { mappings: [{ externalGroup: "calomir-ops", groupId: ops.id }, { externalGroup: "calomir-admins", groupId: administrators }] },
  });
  expect(mapped.status(), await mapped.text()).toBe(204);
  expect((await admin.put("/api/admin/identity-mode", { data: { mode: "combined" } })).status()).toBe(204);
  return providerId;
}

async function signIn(browser: Browser, server: ServerProcess, idp: IdpDriver, user: { readonly username: string; readonly password: string }): Promise<SignedIn> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(server.baseUrl);
  await page.getByRole("link", { name: `Sign in with ${idp.displayName}` }).click();
  await page.waitForURL((url) => url.origin !== server.baseUrl || url.search.includes("signin_error"));
  expect(page.url(), `start should reach the IdP. Server logs:\n${server.logs().slice(-2000)}`).not.toContain("signin_error");
  await idp.fillSignIn(page, user);
  await page.waitForURL((url) => url.origin === server.baseUrl && !url.pathname.startsWith("/api/"));
  expect(page.url(), "sign-in should not end in an error").not.toContain("signin_error");
  const me$ = async (): Promise<Me> => (await (await page.request.get(`${server.baseUrl}/api/me`)).json()) as Me;
  return { page, me: await me$(), me$, close: async (): Promise<void> => { await context.close(); } };
}

/** Pretends the last revalidation was long ago, so the next request refreshes with the IdP. */
async function forceRevalidation(databaseUrl: string): Promise<void> {
  const handle = await new DatabaseOpener(new DatabaseConnector(), "migrations").openAndMigrate(databaseUrl);
  try {
    await handle.fork().nativeUpdate(Session, { method: "oidc" }, { lastValidatedAt: new Date(Date.now() - 60 * 60 * 1000) });
  } finally {
    await handle.close();
  }
}
