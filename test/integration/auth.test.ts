/**
 * Purpose: Integration tests for local sign-in, the guest principal and the global guard in normal mode.
 * Responsibilities: Login/logout, generic failure message, throttling, 401 vs 403, and session revocation; refusals
 *                   name the fields they concern with machine-readable codes (never echoing the input).
 * Dependencies: ../support/test-instance, ../support/test-databases
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PasswordHasher } from "../../src/auth/password-hasher.js";
import { User } from "../../src/db/entities/index.js";
import { createFreshDatabase, runSql, testDialect, withAppDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };

describe(`sign-in and guard on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("treats a visitor without a session as Guest", async () => {
    const me = await instance.agent().get("/api/me");
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ principal: { kind: "guest" }, permissions: [], notices: [], requiredActions: { actions: [], fromGroups: [] }, language: null, defaultLanguage: "en", menuStatus: false, preview: null });
  });

  it("signs in, reports permissions, and signs out", async () => {
    const browser = instance.agent();
    const login = await browser.post("/api/auth/login").send(ADMIN);
    expect(login.status).toBe(200);
    const cookie = String(login.headers["set-cookie"]);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect((await browser.get("/api/me")).body).toMatchObject({ principal: { kind: "user", username: "admin" }, permissions: ["system.admin"] });
    expect((await browser.get("/api/admin/audit")).status).toBe(200);

    expect((await browser.post("/api/auth/logout").send({})).status).toBe(200);
    expect((await browser.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    expect((await browser.get("/api/admin/audit")).status).toBe(401);
  });

  it("gives the same message for a wrong password and an unknown user", async () => {
    const wrongPassword = await instance.agent().post("/api/auth/login").send({ username: "admin", password: "nope" });
    const unknownUser = await instance.agent().post("/api/auth/login").send({ username: "nobody", password: "nope" });
    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownUser.body);
  });

  it("stores only a hash of the session token", async () => {
    const login = await instance.agent().post("/api/auth/login").send(ADMIN);
    const token = /calomir_session=([^;]+)/.exec(String(login.headers["set-cookie"]))?.[1];
    expect(token).toBeDefined();
    const rows = (await runSql(database.url, "select id from calomir_session")) as { id: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.map((row) => row.id)).not.toContain(token);
  });

  it("returns 401 to guests and 403 to users without the permission", async () => {
    expect((await instance.agent().get("/api/admin/password-policy")).status).toBe(401);
    // A signed-in user outside administrators.
    await withAppDatabase(database.url, async (handle) => {
      await handle.fork().insert(User, {
        id: randomUUID(),
        username: "plain",
        displayName: "Plain",
        email: null,
        passwordHash: await new PasswordHasher().hash("plain user password"),
        source: "local",
        disabled: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
    const plain = instance.agent();
    expect((await plain.post("/api/auth/login").send({ username: "plain", password: "plain user password" })).status).toBe(200);
    expect((await plain.get("/api/admin/password-policy")).status).toBe(403);
  });

  it("names the fields a refusal concerns, with codes the interface translates", async () => {
    const admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const invalid = await admin.post("/api/admin/users").send({ username: "", email: "not an email", password: "hunter2-secret-value" });
    expect(invalid.status).toBe(400);
    const body = invalid.body as { error: { code: string; fields: { path: string; code: string }[] } };
    expect(body.error.code).toBe("invalid_input");
    expect(body.error.fields).toEqual(expect.arrayContaining([{ path: "username", code: "required" }, { path: "email", code: "invalid_email" }]));
    expect(JSON.stringify(invalid.body)).not.toContain("hunter2-secret-value");

    const taken = await admin.post("/api/admin/users").send({ username: "admin", password: "another long password" });
    expect(taken.status).toBe(409);
    expect((taken.body as { error: { fields: unknown } }).error.fields).toEqual([{ path: "username", code: "duplicate" }]);
  });

  it("rejects state-changing requests that aren't JSON or come from another origin", async () => {
    const form = await instance.agent().post("/api/auth/login").type("form").send("username=admin&password=x");
    expect(form.status).toBe(403);
    const crossOrigin = await instance.agent().post("/api/auth/login").set("origin", "https://evil.example").send(ADMIN);
    expect(crossOrigin.status).toBe(403);
  });

  it("throttles repeated failures for one username", async () => {
    let last = 0;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      last = (await instance.agent().post("/api/auth/login").send({ username: "throttled-user", password: "wrong" })).status;
    }
    expect(last).toBe(429);
  });

  it("audits sign-ins and failures without secrets", async () => {
    const browser = instance.agent();
    await browser.post("/api/auth/login").send(ADMIN);
    const events = await browser.get("/api/admin/audit?limit=200");
    const actions = (events.body as { action: string }[]).map((event) => event.action);
    expect(actions).toContain("setup.complete");
    expect(actions).toContain("auth.login");
    expect(actions).toContain("auth.login.failed");
    expect(JSON.stringify(events.body)).not.toContain(ADMIN.password);
  });
});
