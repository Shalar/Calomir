/**
 * Purpose: Integration tests for local MFA, host-side recovery links, identity modes and single-user auto-login.
 * Responsibilities: TOTP enrolment, sign-in, replay rejection and one-time recovery codes; recovery tokens that
 *                   work once, expire, and give a one-hour session; IdP-only mode rules; single-user conditions.
 * Dependencies: otplib, ../support/test-instance, ../support/test-databases, ../../src/cli/recovery-command
 */
import { generate } from "otplib";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RecoveryCommand } from "../../src/cli/recovery-command.js";
import { LoginChallenge, Session } from "../../src/db/entities/index.js";
import { createFreshDatabase, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const SECOND = { username: "second", password: "another horse battery" };

const tokenOf = (link: string): string => link.slice(link.indexOf("#") + 1);

/** The Set-Cookie header for the session cookie. */
function sessionCookieOf(response: supertest.Response): string {
  const header: unknown = response.headers["set-cookie"];
  return (Array.isArray(header) ? header.map(String) : []).find((cookie) => cookie.startsWith("calomir_session=")) ?? "";
}

describe(`MFA, recovery and identity modes on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;

  const recoveryLink = async (username?: string): Promise<string> =>
    (await new RecoveryCommand(instance.settings).run({ username, baseUrl: "https://dash.example/" })).url;

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.post("/api/admin/users").send(SECOND)).status).toBe(201);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  describe("TOTP", () => {
    let secret = "";
    let recoveryCodes: string[] = [];
    let enrolmentCode = "";
    let browser: supertest.Agent;

    it("enrols and confirms with a current code", async () => {
      browser = instance.agent();
      expect((await browser.post("/api/auth/login").send(SECOND)).status).toBe(200);
      const begun = await browser.post("/api/me/mfa/enrollment").send({});
      expect(begun.status).toBe(201);
      const enrollment = begun.body as { secret: string; otpauthUri: string };
      secret = enrollment.secret;
      expect(enrollment.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
      expect((await browser.post("/api/me/mfa/confirmation").send({ code: "000000" })).status).toBe(400);
      enrolmentCode = await generate({ secret });
      const confirmed = await browser.post("/api/me/mfa/confirmation").send({ code: enrolmentCode });
      expect(confirmed.status).toBe(201);
      recoveryCodes = (confirmed.body as { recoveryCodes: string[] }).recoveryCodes;
      expect(recoveryCodes).toHaveLength(8);
      expect((await browser.get("/api/me/mfa")).body).toEqual({ enabled: true, pending: false, recoveryCodesLeft: 8 });
    });

    it("asks for a code at sign-in, rejects a replayed code and accepts the next one", async () => {
      const client = instance.agent();
      const first = await client.post("/api/auth/login").send(SECOND);
      expect(first.status).toBe(200);
      const { mfaRequired, challenge } = first.body as { mfaRequired: boolean; challenge: string };
      expect(mfaRequired).toBe(true);
      expect((await client.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });

      // The exact code used to confirm enrolment counts as used. (Generating it again could land in the next time step
      // and give a fresh, valid code, which made this test flaky.)
      const replayed = await client.post("/api/auth/login/mfa").send({ challenge, code: enrolmentCode });
      expect(replayed.status).toBe(401);
      const next = await generate({ secret, epoch: Math.floor(Date.now() / 1000) + 30 });
      const accepted = await client.post("/api/auth/login/mfa").send({ challenge, code: next });
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
      expect((await client.get("/api/me")).body).toMatchObject({ principal: { kind: "user", username: "second", sessionMethod: "local", source: "local", providers: [] } });

      const again = instance.agent();
      const second = (await again.post("/api/auth/login").send(SECOND)).body as { challenge: string };
      expect((await again.post("/api/auth/login/mfa").send({ challenge: second.challenge, code: next })).status).toBe(401);
    });

    it("counts simultaneous wrong codes against the challenge's limit of five", async () => {
      const client = instance.agent();
      const { challenge } = (await client.post("/api/auth/login").send(SECOND)).body as { challenge: string };
      const answers = await Promise.all(Array.from({ length: 12 }, async () => client.post("/api/auth/login/mfa").send({ challenge, code: "000000" })));
      const messages = answers.map((answer) => (answer.body as { error: { message: string } }).error.message);
      expect(answers.every((answer) => answer.status === 401)).toBe(true);
      expect(messages.filter((message) => message.includes("isn't right"))).toHaveLength(5);
      // Out of attempts: even a right code is refused now (and isn't used up).
      const right = await client.post("/api/auth/login/mfa").send({ challenge, code: recoveryCodes[7] ?? "" });
      expect(right.status).toBe(401);
      expect((right.body as { error: { message: string } }).error.message).toContain("expired");
    });

    it("accepts each recovery code once", async () => {
      const code = recoveryCodes[0] ?? "";
      const signIn = async (): Promise<number> => {
        const client = instance.agent();
        const { challenge } = (await client.post("/api/auth/login").send(SECOND)).body as { challenge: string };
        return (await client.post("/api/auth/login/mfa").send({ challenge, code })).status;
      };
      expect(await signIn()).toBe(200);
      expect(await signIn()).toBe(401);
      expect((await browser.get("/api/me/mfa")).body).toMatchObject({ recoveryCodesLeft: 7 });
    });

    it("lets only one of several simultaneous sign-ins use the same recovery code", async () => {
      const code = recoveryCodes[1] ?? "";
      const challenges = await Promise.all(Array.from({ length: 4 }, async () => {
        const client = instance.agent();
        const { challenge } = (await client.post("/api/auth/login").send(SECOND)).body as { challenge: string };
        return { client, challenge };
      }));
      const statuses = await Promise.all(challenges.map(async ({ client, challenge }) => (await client.post("/api/auth/login/mfa").send({ challenge, code })).status));
      expect(statuses.filter((status) => status === 200)).toHaveLength(1);
      expect((await browser.get("/api/me/mfa")).body).toMatchObject({ recoveryCodesLeft: 6 });
    });

    it("lets an admin reset a user's MFA", async () => {
      const users = (await admin.get("/api/admin/users")).body as { id: string; username: string }[];
      const id = users.find((entry) => entry.username === "second")?.id ?? "";
      expect((await admin.delete(`/api/admin/users/${id}/mfa`).send({})).status).toBe(204);
      const login = await instance.agent().post("/api/auth/login").send(SECOND);
      expect(login.body).toMatchObject({ principal: { kind: "user", username: "second" } });
    });
  });

  describe("recovery links", () => {
    it("refuses a non-admin and picks the first admin by default", async () => {
      await expect(recoveryLink("second")).rejects.toThrow(/not an administrator/);
      await expect(recoveryLink("nobody")).rejects.toThrow(/No enabled administrator/);
      const link = await recoveryLink();
      expect(link).toMatch(/^https:\/\/dash\.example\/recover#[A-Za-z0-9_-]+$/);
    });

    it("signs in once for one hour and audits the issue", async () => {
      const token = tokenOf(await recoveryLink("admin"));
      const client = instance.agent();
      const redeemed = await client.post("/api/auth/recover").send({ token });
      expect(redeemed.status).toBe(200);
      expect(redeemed.body).toMatchObject({ principal: { username: "admin", sessionMethod: "recovery" }, notices: ["recoverySession"] });
      // The browser keeps the cookie only as long as the server honours the session: one hour, not 90 days.
      expect(sessionCookieOf(redeemed)).toContain("Max-Age=3600;");
      expect(sessionCookieOf(await instance.agent().post("/api/auth/login").send(ADMIN))).toContain(`Max-Age=${String(90 * 24 * 60 * 60)};`);
      expect((await instance.agent().post("/api/auth/recover").send({ token })).status).toBe(401);

      const sessions = await withAppDatabase(database.url, async (handle) => handle.fork().find(Session, { method: "recovery" }));
      expect(sessions).toHaveLength(1);
      const lifetime = (sessions[0]?.expiresAt.getTime() ?? 0) - Date.now();
      expect(lifetime).toBeGreaterThan(55 * 60 * 1000);
      expect(lifetime).toBeLessThanOrEqual(60 * 60 * 1000);

      const audit = (await admin.get("/api/admin/audit")).body as { entries?: { action: string }[] } | { action: string }[];
      const actions = (Array.isArray(audit) ? audit : (audit.entries ?? [])).map((entry) => entry.action);
      expect(actions).toContain("auth.recovery.issued");
    });

    it("rejects an expired token", async () => {
      const token = tokenOf(await recoveryLink("admin"));
      await withAppDatabase(database.url, async (handle) => {
        await handle.fork().nativeUpdate(LoginChallenge, { kind: "recovery" }, { expiresAt: new Date(Date.now() - 1000) });
      });
      expect((await instance.agent().post("/api/auth/recover").send({ token })).status).toBe(401);
    });
  });

  describe("identity modes", () => {
    let providerId = "";

    it("needs an enabled provider before leaving local mode", async () => {
      expect((await admin.put("/api/admin/identity-mode").send({ mode: "combined" })).status).toBe(409);
      const created = await admin.post("/api/admin/oidc-providers").send({
        slug: "test-idp", displayName: "Test IdP", issuer: "https://idp.invalid/realms/test", clientId: "calomir", clientSecret: "s3cret-value",
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      providerId = (created.body as { id: string }).id;
      const listed = JSON.stringify((await admin.get("/api/admin/oidc-providers")).body);
      expect(listed).not.toContain("s3cret-value");
      expect((await admin.put("/api/admin/identity-mode").send({ mode: "combined" })).status).toBe(204);
      expect((await instance.agent().get("/api/auth/options")).body).toMatchObject({
        mode: "combined", localLogin: true, providers: [{ slug: "test-idp", displayName: "Test IdP" }],
      });
    });

    it("refuses IdP-only from a local session, allows it from a recovery session, then lets only administrators use a local password", async () => {
      const PLAIN = { username: "plain", password: "violet kettle orbit staple" };
      expect((await admin.post("/api/admin/users").send(PLAIN)).status).toBe(201);
      // Outside single sign-on only (here: local accounts and single sign-on), any local account may sign in.
      expect((await instance.agent().post("/api/auth/login").send(PLAIN)).status).toBe(200);
      expect((await admin.put("/api/admin/identity-mode").send({ mode: "idp" })).status).toBe(409);
      const recovered = instance.agent();
      expect((await recovered.post("/api/auth/recover").send({ token: tokenOf(await recoveryLink("admin")) })).status).toBe(200);
      expect((await recovered.put("/api/admin/identity-mode").send({ mode: "idp" })).status).toBe(204);

      expect((await admin.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
      // Single sign-on only: a local password works only for administrators (the break-glass way in, audited as such).
      const plain = await instance.agent().post("/api/auth/login").send(PLAIN);
      expect(plain.status).toBe(403);
      expect((plain.body as { error: { message: string } }).error.message).toBe("Local sign-in is turned off. Sign in with your identity provider.");
      expect((await instance.agent().post("/api/auth/login").send({ ...PLAIN, password: "wrong wrong wrong wrong" })).status).toBe(401);
      const breakGlass = instance.agent();
      expect((await breakGlass.post("/api/auth/login").send(ADMIN)).status).toBe(200);
      const audit = (await breakGlass.get("/api/admin/audit")).body as { action: string; details: Record<string, unknown> | null }[];
      // MariaDB keeps event times to the second, so look among the sign-in events rather than at the newest.
      expect(audit.filter((entry) => entry.action === "auth.login").map((entry) => entry.details)).toContainEqual({ method: "local", breakGlass: true });
      expect((await instance.agent().get("/api/auth/options")).body).toMatchObject({ mode: "idp", localLogin: false });

      expect((await recovered.put("/api/admin/identity-mode").send({ mode: "local" })).status).toBe(204);
      expect((await recovered.delete(`/api/admin/oidc-providers/${providerId}`).send({})).status).toBe(204);
      expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    });
  });
});

describe(`single-user auto-login on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({
      config: { singleUser: { enabled: true, acknowledgeRisk: false, allowedNetworks: ["127.0.0.0/8", "::1/128"] }, trustedProxies: ["loopback"] },
    });
    await instance.completeSetup(database.url, { username: "owner" });
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("signs in the passwordless sole admin from an allowed address and shows the warning", async () => {
    const me = await instance.agent().get("/api/me");
    expect(me.body).toMatchObject({
      principal: { kind: "user", username: "owner", sessionMethod: "single-user" },
      permissions: ["system.admin"],
      notices: ["singleUserAutoLogin"],
    });
  });

  it("does nothing for a client outside the allowed networks", async () => {
    const me = await instance.agent().get("/api/me").set("X-Forwarded-For", "203.0.113.7");
    expect(me.body).toMatchObject({ principal: { kind: "guest" } });
  });

  it("turns off once a second user exists", async () => {
    const owner = instance.agent();
    const created = await owner.post("/api/admin/users").send(SECOND);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect((await instance.agent().get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    expect((await owner.delete(`/api/admin/users/${(created.body as { id: string }).id}`).send({})).status).toBe(401);
  });
});

describe(`passwordless first admin on ${testDialect}`, () => {
  it("is refused when single-user mode is off", async () => {
    const database = await createFreshDatabase();
    const instance = await TestInstance.start();
    try {
      await expect(instance.completeSetup(database.url, { username: "owner" })).rejects.toThrow(/Admin step failed: 400/);
    } finally {
      await instance.stop();
      await database.dispose();
    }
  });
});
