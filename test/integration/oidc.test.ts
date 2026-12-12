/**
 * Purpose: Integration tests for OIDC sign-in against a real (local, fake) OpenID Provider.
 * Responsibilities: First sign-in with mapped groups, revalidation picking up IdP group changes and refusals,
 *                   linking to a local user by verified email (opt-in), IdP-only mode, and negative cases: wrong or replayed state, a callback finished in another
 *                   browser, wrong nonce, bad signature, wrong audience, and back-channel logout.
 * Dependencies: node:http, supertest, ../support/fake-idp, ../support/test-instance, ../support/test-databases
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Session, User } from "../../src/db/entities/index.js";
import type { MailMessage } from "../../src/email/email-transport.js";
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
  let providerId: string;
  let opsId: string;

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

  const mail: MailMessage[] = [];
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
    instance = await TestInstance.start({ mailTransport: { send: async (_config, message): Promise<void> => { mail.push(message); return Promise.resolve(); } } });
    await instance.completeSetup(database.url, ADMIN);
    server = createServer(instance.server.host.requestListener);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

    admin = browser();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const ops = await admin.post("/api/admin/groups").send({ key: "ops", name: "Ops" });
    opsId = (ops.body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${opsId}/permissions/audit.read`).send({})).status).toBe(204);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";

    const provider = await admin.post("/api/admin/oidc-providers").send({
      slug: SLUG, displayName: "Fake IdP", issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureHttp: true,
    });
    expect(provider.status, JSON.stringify(provider.body)).toBe(201);
    providerId = (provider.body as { id: string }).id;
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
    expect(me.principal).toMatchObject({ kind: "user", username: "alice", sessionMethod: "oidc", source: "oidc", providers: ["Fake IdP"] });
    expect(me.permissions).toEqual(["audit.read"]);
    const stored = await withAppDatabase(database.url, async (handle) => handle.fork().findOne(User, { username: "alice" }));
    expect(stored).toMatchObject({ source: "oidc", email: "alice@example.test" });
    expect(stored?.passwordHash ?? null).toBeNull();

    // A second sign-in reuses the account (matched by provider and subject).
    await signIn(alice);
    expect(await withAppDatabase(database.url, async (handle) => handle.fork().count(User, { username: { $like: "alice%" } }))).toBe(1);
  });

  it("trusts a single sign-on user's email only while the provider vouches for it", async () => {
    const dana = { sub: "sub-dana", preferredUsername: "dana", groups: [] };
    const stored = async (): Promise<User | null> => withAppDatabase(database.url, async (handle) => handle.fork().findOne(User, { username: "dana" }));
    await signIn(idp.addUser({ ...dana, email: "dana@example.test", emailVerified: true }));
    expect((await stored())?.emailVerifiedAt).not.toBeNull();
    // The address changes at the provider, unverified: Calomir takes it but no longer trusts it (Link by email skips it).
    await signIn(idp.addUser({ ...dana, email: "someone-else@example.test", emailVerified: false }));
    expect(await stored()).toMatchObject({ email: "someone-else@example.test", emailVerifiedAt: null });
    await signIn(idp.addUser({ ...dana, email: "someone-else@example.test", emailVerified: true }));
    expect((await stored())?.emailVerifiedAt).not.toBeNull();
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

  const setLinkByEmail = async (on: boolean, trustEmails = false): Promise<void> => {
    const updated = await admin.put(`/api/admin/oidc-providers/${providerId}`).send({
      slug: SLUG, displayName: "Fake IdP", issuer: idp.issuer, clientId: idp.clientId, allowInsecureHttp: true, linkByVerifiedEmail: on, trustEmails,
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(204);
  };

  const createLocal = async (username: string, email: string): Promise<string> => {
    const created = await admin.post("/api/admin/users").send({ username, email, password: "Quiet-kettle-orbit-42" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return (created.body as { id: string }).id;
  };

  const userIdOf = async (client: supertest.Agent): Promise<string> =>
    ((await client.get("/api/me")).body as { principal: { id: string } }).principal.id;

  it("links a local user by verified email only when the provider allows it, and hands the account to the IdP", async () => {
    const carolId = await createLocal("carol", " Carol@Example.TEST ");
    const stored = await withAppDatabase(database.url, async (handle) => handle.fork().findOne(User, { id: carolId }));
    expect(stored?.email).toBe("carol@example.test");
    const local = browser();
    expect((await local.post("/api/auth/login").send({ username: "carol", password: "Quiet-kettle-orbit-42" })).status).toBe(200);

    // Off (the default): a new account, even with a verified email.
    const off = await signIn(idp.addUser({ sub: "sub-carol-1", preferredUsername: "carol-a", email: "carol@example.test", emailVerified: true, groups: [] }));
    expect(await userIdOf(off.client)).not.toBe(carolId);

    await setLinkByEmail(true);
    try {
      // On, but the provider doesn't say the email is verified: a new account.
      const unverified = await signIn(idp.addUser({ sub: "sub-carol-2", preferredUsername: "carol-b", email: "CAROL@example.test", emailVerified: false, groups: [] }));
      expect(await userIdOf(unverified.client)).not.toBe(carolId);

      // On and verified: Carol's account, now run by the IdP.
      const linked = await signIn(idp.addUser({ sub: "sub-carol-3", preferredUsername: "carol-c", email: "Carol@example.test", emailVerified: true, groups: ["idp-ops"] }));
      expect((await linked.client.get("/api/me")).body).toMatchObject({ principal: { id: carolId, username: "carol", sessionMethod: "oidc" }, permissions: ["audit.read"] });
      expect((await local.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
      expect((await browser().post("/api/auth/login").send({ username: "carol", password: "Quiet-kettle-orbit-42" })).status).not.toBe(200);
      const after = await withAppDatabase(database.url, async (handle) => handle.fork().findOne(User, { id: carolId }, { populate: ["passwordHash"] }));
      expect(after).toMatchObject({ source: "oidc", email: "carol@example.test" });
      expect(after?.passwordHash ?? null).toBeNull();
      const users = (await admin.get("/api/admin/users")).body as { id: string; identities: { subject: string }[] }[];
      expect(users.find((user) => user.id === carolId)?.identities.map((identity) => identity.subject)).toEqual(["sub-carol-3"]);
      // Its name and email now come from the IdP.
      expect((await admin.patch(`/api/admin/users/${carolId}`).send({ email: "other@example.test" })).status).toBe(409);
    } finally {
      await setLinkByEmail(false);
    }
  });

  it("says why a first sign-in didn't link, and merges the new user into the local one", async () => {
    const frankId = await createLocal("frank", "frank@example.test");
    const first = await signIn(idp.addUser({ sub: "sub-frank", preferredUsername: "frank-idp", email: "frank@example.test", emailVerified: false, groups: ["idp-ops"] }));
    const newId = await userIdOf(first.client);
    expect(newId).not.toBe(frankId);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; target: string | null; details: Record<string, unknown> | null }[];
    expect(audit.find((event) => event.action === "auth.login" && event.target === newId)?.details).toMatchObject({ firstSignIn: true, linkSkipped: "linkingOff", sameEmailAs: "frank" });
    const users = (await admin.get("/api/admin/users")).body as { id: string; sameEmailAs: { id: string; username: string } | null }[];
    expect(users.find((user) => user.id === newId)?.sameEmailAs).toEqual({ id: frankId, username: "frank" });
    expect(users.find((user) => user.id === frankId)?.sameEmailAs).toBeNull();

    expect((await admin.post(`/api/admin/users/${frankId}/merge`).send({ intoUserId: newId })).status).toBe(409); // a local user can't be merged
    expect((await admin.post(`/api/admin/users/${newId}/merge`).send({ intoUserId: frankId })).status).toBe(204);
    expect((await first.client.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    const again = await signIn(idp.users.get("sub-frank") ?? idp.addUser({ sub: "sub-frank", preferredUsername: "frank-idp", email: "frank@example.test", emailVerified: false, groups: ["idp-ops"] }));
    expect((await again.client.get("/api/me")).body).toMatchObject({ principal: { id: frankId, username: "frank", sessionMethod: "oidc" }, permissions: ["audit.read"] });
    const after = (await admin.get("/api/admin/users")).body as { id: string }[];
    expect(after.some((user) => user.id === newId)).toBe(false);
    expect((await admin.get("/api/admin/audit")).body).toEqual(expect.arrayContaining([expect.objectContaining({ action: "users.merge", target: frankId })]));
  });

  it("offers to link through the local account's confirmed address when the provider can't vouch for the email", async () => {
    expect((await admin.put("/api/admin/email").send({ enabled: true, host: "smtp.example.test", port: 587, security: "starttls", username: "", from: "calomir@example.test", publicUrl: "https://dash.example.test" })).status).toBe(200);
    const confirm = async (userId: string): Promise<void> => {
      await withAppDatabase(database.url, async (handle) => { await handle.fork().nativeUpdate(User, { id: userId }, { emailVerifiedAt: new Date() }); });
    };
    const ginaId = await createLocal("gina", "gina@example.test");
    const unconfirmedId = await createLocal("ivan", "ivan@example.test");
    await setLinkByEmail(true);
    try {
      // The local address isn't confirmed in Calomir: no offer, a new user as before.
      const plain = await signIn(idp.addUser({ sub: "sub-ivan", preferredUsername: "ivan-idp", email: "ivan@example.test", emailVerified: false, groups: [] }));
      expect(await userIdOf(plain.client)).not.toBe(unconfirmedId);

      await confirm(ginaId);
      const held = await signIn(idp.addUser({ sub: "sub-gina", preferredUsername: "gina-idp", email: "gina@example.test", emailVerified: false, groups: ["idp-ops"] }));
      expect(held.location).toBe("/link-account?to=g***%40example.test");
      expect((await held.client.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
      const letter = mail.at(-1);
      expect(letter?.to).toBe("gina@example.test");
      const token = decodeURIComponent(/\/link-account\/confirm\?token=([A-Za-z0-9_%-]+)/.exec(letter?.text ?? "")?.[1] ?? "");
      // Another browser can't use the link.
      expect((await browser().post("/api/auth/oidc-link/confirm").send({ token })).status).toBe(422);
      const linked = await held.client.post("/api/auth/oidc-link/confirm").send({ token });
      expect(linked.status, JSON.stringify(linked.body)).toBe(200);
      expect((await held.client.get("/api/me")).body).toMatchObject({ principal: { id: ginaId, username: "gina", sessionMethod: "oidc" }, permissions: ["audit.read"] });
      expect((await held.client.post("/api/auth/oidc-link/confirm").send({ token })).status).toBe(422); // used once

      // Or continue as a new user.
      const hankId = await createLocal("hank", "hank@example.test");
      await confirm(hankId);
      const other = await signIn(idp.addUser({ sub: "sub-hank", preferredUsername: "hank-idp", email: "hank@example.test", emailVerified: false, groups: [] }));
      expect(other.location).toContain("/link-account");
      expect((await other.client.post("/api/auth/oidc-link/new").send({})).status).toBe(200);
      const newId = await userIdOf(other.client);
      expect(newId).not.toBe(hankId);
      expect((await other.client.post("/api/auth/oidc-link/new").send({})).status).toBe(422);
    } finally {
      await setLinkByEmail(false);
    }
  });

  it("links straight away when the provider is trusted for emails and the local address is confirmed", async () => {
    const julesId = await createLocal("jules", "jules@example.test");
    const kimId = await createLocal("kim", "kim@example.test");
    await withAppDatabase(database.url, async (handle) => { await handle.fork().nativeUpdate(User, { id: julesId }, { emailVerifiedAt: new Date() }); });
    await setLinkByEmail(true, true);
    try {
      // Unverified at the provider, confirmed in Calomir: linked, no emailed link.
      const sent = mail.length;
      const linked = await signIn(idp.addUser({ sub: "sub-jules", preferredUsername: "jules-idp", email: "jules@example.test", emailVerified: false, groups: [] }));
      expect((await linked.client.get("/api/me")).body).toMatchObject({ principal: { id: julesId, username: "jules", sessionMethod: "oidc" } });
      expect(mail.length).toBe(sent);

      // The local address isn't confirmed: a new user, and the audit says why.
      const plain = await signIn(idp.addUser({ sub: "sub-kim", preferredUsername: "kim-idp", email: "kim@example.test", emailVerified: false, groups: [] }));
      const newId = await userIdOf(plain.client);
      expect(newId).not.toBe(kimId);
      const audit = (await admin.get("/api/admin/audit")).body as { action: string; target: string | null; details: Record<string, unknown> | null }[];
      expect(audit.find((event) => event.action === "auth.login" && event.target === newId)?.details).toMatchObject({ linkSkipped: "localUnconfirmed", sameEmailAs: "kim" });
    } finally {
      await setLinkByEmail(false);
    }
  });

  it("refuses to link a disabled local user, and keeps local users' emails unique", async () => {
    const daveId = await createLocal("dave", "dave@example.test");
    expect((await admin.post("/api/admin/users").send({ username: "dave2", email: "DAVE@example.test", password: "Quiet-kettle-orbit-42" })).status).toBe(409);
    const ericId = await createLocal("eric", "eric@example.test");
    expect((await admin.patch(`/api/admin/users/${ericId}`).send({ email: "dave@example.test" })).status).toBe(409);
    expect((await admin.patch(`/api/admin/users/${daveId}`).send({ disabled: true })).status).toBe(204);

    await setLinkByEmail(true);
    try {
      const { location } = await signIn(idp.addUser({ sub: "sub-dave", preferredUsername: "dave-idp", email: "dave@example.test", emailVerified: true, groups: [] }));
      expect(location).toContain("signin_error=");
      const linkedOrCreated = await withAppDatabase(database.url, async (handle) => handle.fork().count(User, { username: "dave-idp" }));
      expect(linkedOrCreated).toBe(0);
      const users = (await admin.get("/api/admin/users")).body as { id: string; source: string; identities: unknown[] }[];
      expect(users.find((user) => user.id === daveId)).toMatchObject({ source: "local", identities: [] });
    } finally {
      await setLinkByEmail(false);
    }
  });

  it("switches to IdP-only from an IdP admin session and keeps OIDC sign-in working", async () => {
    const { client } = await signIn(boss);
    expect((await client.get("/api/me")).body).toMatchObject({ principal: { username: "boss", sessionMethod: "oidc" }, permissions: ["system.admin"] });
    expect((await client.put("/api/admin/identity-mode").send({ mode: "idp" })).status).toBe(204);
    expect((await admin.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    // Only administrators may still use a local password (break-glass).
    expect((await browser().post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const again = await signIn(alice);
    expect((await again.client.get("/api/me")).body).toMatchObject({ principal: { username: "alice" } });
    expect((await client.put("/api/admin/identity-mode").send({ mode: "local" })).status).toBe(204);
    expect((await again.client.get("/api/auth/options")).body).toMatchObject({ mode: "local", localLogin: true, providers: [] });
  });
});
