/**
 * Purpose: Integration tests for OIDC sign-in against a real (local, fake) OpenID Provider.
 * Responsibilities: First sign-in with mapped groups, revalidation picking up IdP group changes and refusals,
 *                   IdP-only mode, and negative cases: wrong or replayed state, a callback finished in another
 *                   browser, wrong nonce, bad signature, wrong audience, and back-channel logout.
 * Dependencies: node:http, supertest, ../support/fake-idp, ../support/test-instance, ../support/test-databases
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Session, User } from "../../src/db/entities/index.js";
import { FakeIdp, type FakeIdpUser } from "../support/fake-idp.js";
import { createFreshDatabase, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const SLUG = "fake";

describe(`OIDC sign-in on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let server: Server;
  let baseUrl: string;
  let idp: FakeIdp;
  let admin: supertest.Agent;
  let alice: FakeIdpUser;
  let boss: FakeIdpUser;

  // A fixed port, so the redirect_uri at start and at the callback is the same (supertest would pick a new port per request).
  const browser = (): supertest.Agent => supertest.agent(baseUrl);

  const startAt = async (client: supertest.Agent): Promise<string> => {
    const started = await client.get(`/api/auth/oidc/${SLUG}/start`).query({ returnTo: "/after" });
    expect(started.status, JSON.stringify(started.body)).toBe(302);
    return String(started.headers["location"]);
  };

  const finishAt = async (client: supertest.Agent, callback: URL): Promise<string> => {
    const finished = await client.get(`${callback.pathname}${callback.search}`);
    expect(finished.status).toBe(302);
    return String(finished.headers["location"]);
  };

  const signIn = async (user: FakeIdpUser, client = browser()): Promise<{ client: supertest.Agent; location: string }> => {
    idp.currentUser = user;
    const location = await finishAt(client, await idp.authorize(await startAt(client)));
    return { client, location };
  };

  const forceRevalidation = async (): Promise<void> => {
    await withAppDatabase(database.url, async (handle) => {
      await handle.fork().nativeUpdate(Session, { method: "oidc" }, { lastValidatedAt: new Date(Date.now() - 60 * 60 * 1000) });
    });
  };

  beforeAll(async () => {
    idp = await FakeIdp.start();
    alice = idp.addUser({ sub: "sub-alice", preferredUsername: "alice", email: "alice@example.test", groups: ["idp-ops"] });
    boss = idp.addUser({ sub: "sub-boss", preferredUsername: "boss", groups: ["idp-admins"] });
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    server = createServer(instance.server.host.requestListener);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

    admin = browser();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const ops = await admin.post("/api/admin/groups").send({ key: "ops", name: "Ops" });
    const opsId = (ops.body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${opsId}/permissions/audit.read`).send({})).status).toBe(204);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";

    const provider = await admin.post("/api/admin/oidc-providers").send({
      slug: SLUG, displayName: "Fake IdP", issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureHttp: true,
    });
    expect(provider.status, JSON.stringify(provider.body)).toBe(201);
    const providerId = (provider.body as { id: string }).id;
    const mapped = await admin.put(`/api/admin/oidc-providers/${providerId}/mappings`).send({
      mappings: [{ externalGroup: "idp-ops", groupId: opsId }, { externalGroup: "idp-admins", groupId: administrators }],
    });
    expect(mapped.status, JSON.stringify(mapped.body)).toBe(204);
    expect((await admin.put("/api/admin/identity-mode").send({ mode: "combined" })).status).toBe(204);
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => server.close(() => { resolveClose(); }));
    await instance.stop();
    await idp.stop();
    await database.dispose();
  });

  it("creates the user at first sign-in with groups from the claims", async () => {
    const { client, location } = await signIn(alice);
    expect(location).toBe("/after");
    const me = (await client.get("/api/me")).body as { principal: Record<string, unknown>; permissions: string[] };
    expect(me.principal).toMatchObject({ kind: "user", username: "alice", sessionMethod: "oidc" });
    expect(me.permissions).toEqual(["audit.read"]);
    const stored = await withAppDatabase(database.url, async (handle) => handle.fork().findOne(User, { username: "alice" }));
    expect(stored).toMatchObject({ source: "oidc", email: "alice@example.test" });
    expect(stored?.passwordHash ?? null).toBeNull();

    // A second sign-in reuses the account (matched by provider and subject).
    await signIn(alice);
    expect(await withAppDatabase(database.url, async (handle) => handle.fork().count(User, { username: { $like: "alice%" } }))).toBe(1);
  });

  it("applies group changes at the IdP on revalidation, and ends the session when the IdP refuses", async () => {
    const { client } = await signIn(alice);
    expect((await client.get("/api/admin/audit")).status).toBe(200);
    alice.groups = [];
    await forceRevalidation();
    expect((await client.get("/api/admin/audit")).status).toBe(403);
    expect((await client.get("/api/me")).body).toMatchObject({ principal: { username: "alice" }, permissions: [] });

    alice.groups = ["idp-ops"];
    await forceRevalidation();
    expect((await client.get("/api/admin/audit")).status).toBe(200);

    idp.refuseRefresh = true;
    try {
      await forceRevalidation();
      expect((await client.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    } finally {
      idp.refuseRefresh = false;
    }
  });

  it("rejects a tampered state", async () => {
    const client = browser();
    idp.currentUser = alice;
    const callback = await idp.authorize(await startAt(client));
    callback.searchParams.set("state", "not-the-state");
    expect(await finishAt(client, callback)).toMatch(/^\/\?signin_error=/);
    expect((await client.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
  });

  it("rejects a replayed callback", async () => {
    const client = browser();
    idp.currentUser = alice;
    const callback = await idp.authorize(await startAt(client));
    expect(await finishAt(client, callback)).toBe("/after");
    const other = browser();
    await startAt(other);
    expect(await finishAt(client, callback)).toMatch(/^\/\?signin_error=/);
  });

  it("rejects a callback finished in a different browser (login CSRF)", async () => {
    const attacker = browser();
    idp.currentUser = alice;
    const callback = await idp.authorize(await startAt(attacker));
    const victim = browser();
    expect(await finishAt(victim, callback)).toMatch(/^\/\?signin_error=/);
    expect((await victim.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
  });

  it.each([
    ["a wrong nonce", { nonce: "some-other-nonce" }],
    ["a signature from an unknown key", { foreignKey: true }],
    ["a wrong audience", { audience: "someone-else" }],
    ["a wrong issuer", { issuer: "http://127.0.0.1:1/evil" }],
  ] as const)("rejects an ID token with %s", async (_label, tamper) => {
    const client = browser();
    idp.currentUser = alice;
    const callback = await idp.authorize(await startAt(client));
    idp.nextTamper = tamper;
    expect(await finishAt(client, callback)).toMatch(/^\/\?signin_error=/);
    expect((await client.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
  });

  it("ends the session on a valid back-channel logout and ignores a forged one", async () => {
    const { client } = await signIn(alice);
    const sid = idp.lastSidFor(alice.sub) ?? "";
    const forged = await supertest(baseUrl).post(`/api/auth/oidc/${SLUG}/backchannel-logout`).type("form").send({ logout_token: await idp.logoutToken({ sid }, { foreignKey: true }) });
    expect(forged.status).toBeGreaterThanOrEqual(400);
    expect((await client.get("/api/me")).body).toMatchObject({ principal: { username: "alice" } });

    const valid = await supertest(baseUrl).post(`/api/auth/oidc/${SLUG}/backchannel-logout`).type("form").send({ logout_token: await idp.logoutToken({ sid }) });
    expect(valid.status).toBe(200);
    expect((await client.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
  });

  it("switches to IdP-only from an IdP admin session and keeps OIDC sign-in working", async () => {
    const { client } = await signIn(boss);
    expect((await client.get("/api/me")).body).toMatchObject({ principal: { username: "boss", sessionMethod: "oidc" }, permissions: ["system.admin"] });
    expect((await client.put("/api/admin/identity-mode").send({ mode: "idp" })).status).toBe(204);
    expect((await admin.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    expect((await browser().post("/api/auth/login").send(ADMIN)).status).toBe(403);
    const again = await signIn(alice);
    expect((await again.client.get("/api/me")).body).toMatchObject({ principal: { username: "alice" } });
    expect((await client.put("/api/admin/identity-mode").send({ mode: "local" })).status).toBe(204);
    expect((await again.client.get("/api/auth/options")).body).toMatchObject({ mode: "local", localLogin: true, providers: [] });
  });
});
