/**
 * Purpose: Integration tests for password policies and changing one's own password, on every database.
 * Responsibilities: Default policy with per-class counts; group policies that apply to members and to members
 *                   of inheriting groups; strictest rule wins; Guest refused; who may edit; a user's effective
 *                   policy; self-service change (wrong current password, policy, other sessions signed out);
 *                   held sign-ins (password no longer compliant, two-factor required) until the action is done.
 * Dependencies: ../support/test-instance, ../support/test-databases
 */
import type supertest from "supertest";
import { generate } from "otplib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const BASE_POLICY = { minLength: 12, minUppercase: 0, minLowercase: 0, minDigits: 1, minSymbols: 0, minStrength: 0, disallowUsername: true, requireMfa: false };

describe(`password policies on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const ids = new Map<string, string>();
  const id = (key: string): string => ids.get(key) ?? "";

  const createUser = async (username: string, password: string): Promise<supertest.Response> => admin.post("/api/admin/users").send({ username, password });
  const signIn = async (username: string, password: string): Promise<supertest.Agent> => {
    const agent = instance.agent();
    expect((await agent.post("/api/auth/login").send({ username, password })).status).toBe(200);
    return agent;
  };

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = await signIn(ADMIN.username, ADMIN.password);
    expect((await admin.put("/api/admin/password-policy").send(BASE_POLICY)).status).toBe(200);
    for (const key of ["staff", "ops"]) {
      const created = await admin.post("/api/admin/groups").send({ key, name: key });
      ids.set(key, (created.body as { id: string }).id);
    }
    expect((await admin.put(`/api/admin/groups/${id("ops")}/parents/${id("staff")}`).send({})).status).toBe(204);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    ids.set("guest", groups.find((group) => group.key === "guest")?.id ?? "");
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("applies the default policy's counts to new users", async () => {
    const refused = await createUser("nodigit", "long enough password");
    expect(refused.status).toBe(400);
    expect((refused.body as { error: { issues: string[] } }).error.issues).toEqual(["Include at least 1 digit."]);
    expect((await createUser("dana", "long enough password 1")).status).toBe(201);
  });

  it("makes members of a group and of groups inheriting it meet the group's stricter policy", async () => {
    const staffPolicy = { ...BASE_POLICY, minLength: 16, minSymbols: 2 };
    expect((await admin.put(`/api/admin/password-policy/groups/${id("staff")}`).send(staffPolicy)).status).toBe(200);
    expect((await admin.get("/api/admin/password-policy/groups")).body).toEqual([{ groupId: id("staff"), policy: staffPolicy }]);

    const created = await createUser("olly", "long enough password 1");
    const ollyId = (created.body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${id("ops")}/members/${ollyId}`).send({})).status).toBe(204);
    // Fine under the default policy, but Staff (which Ops inherits) wants 16 characters and 2 symbols.
    const reset = await admin.put(`/api/admin/users/${ollyId}/password`).send({ password: "Longenough-pw1" });
    expect(reset.status).toBe(400);
    expect((reset.body as { error: { issues: string[] } }).error.issues).toEqual(["Use at least 16 characters.", "Include at least 2 symbols (anything that isn't a letter or digit, spaces included)."]);
    expect((await admin.put(`/api/admin/users/${ollyId}/password`).send({ password: "a much longer password 1!" })).status).toBe(204);

    const olly = await signIn("olly", "a much longer password 1!");
    expect((await olly.get("/api/me/password-policy")).body).toEqual({ policy: staffPolicy, fromGroups: ["staff"] });
  });

  it("takes the strictest value of each rule across all of a user's groups", async () => {
    expect((await admin.put(`/api/admin/password-policy/groups/${id("ops")}`).send({ ...BASE_POLICY, minLength: 14, minUppercase: 1 })).status).toBe(200);
    const olly = await signIn("olly", "a much longer password 1!");
    const effective = (await olly.get("/api/me/password-policy")).body as { policy: Record<string, unknown>; fromGroups: string[] };
    expect(effective.policy).toEqual({ ...BASE_POLICY, minLength: 16, minSymbols: 2, minUppercase: 1 });
    expect(effective.fromGroups).toEqual(["ops", "staff"]);
    expect((await admin.delete(`/api/admin/password-policy/groups/${id("ops")}`).send({})).status).toBe(204);
  });

  it("refuses a policy for Guest and policy edits without settings.manage", async () => {
    expect((await admin.put(`/api/admin/password-policy/groups/${id("guest")}`).send(BASE_POLICY)).status).toBe(409);
    const dana = await signIn("dana", "long enough password 1");
    expect((await dana.put(`/api/admin/password-policy/groups/${id("staff")}`).send(BASE_POLICY)).status).toBe(403);
    expect((await dana.get("/api/admin/password-policy/groups")).status).toBe(403);
  });

  it("lets a user change their own password and signs out their other sessions", async () => {
    const first = await signIn("dana", "long enough password 1");
    const second = await signIn("dana", "long enough password 1");
    expect((await first.post("/api/me/password").send({ currentPassword: "wrong password 1", newPassword: "a new long password 2" })).status).toBe(422);
    const weak = await first.post("/api/me/password").send({ currentPassword: "long enough password 1", newPassword: "short1" });
    expect(weak.status).toBe(400);
    expect((await first.post("/api/me/password").send({ currentPassword: "long enough password 1", newPassword: "a new long password 2" })).status).toBe(204);
    expect((await first.get("/api/me")).body).toMatchObject({ principal: { kind: "user", username: "dana" } });
    expect((await second.get("/api/me")).body).toMatchObject({ principal: { kind: "guest" } });
    await signIn("dana", "a new long password 2");
    expect((await instance.agent().post("/api/me/password").send({ currentPassword: "x", newPassword: "y" })).status).toBe(401);
  });

  it("describes every permission in the catalog", async () => {
    const catalog = (await admin.get("/api/admin/permissions")).body as { name: string; title: string; description: string }[];
    expect(catalog.map((entry) => entry.name)).toEqual(["system.admin", "users.manage", "users.manage.passwords", "groups.manage", "settings.manage", "menu.manage", "menu.status", "appearance.manage", "widgets.manage", "secrets.manage", "icons.manage", "audit.read"]);
    expect(catalog.every((entry) => entry.title.length > 0 && entry.description.length > 20)).toBe(true);
  });

  it("makes a user whose password no longer meets their policy change it before doing anything else", async () => {
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
    expect((await admin.put(`/api/admin/password-policy/groups/${administrators}`).send({ ...BASE_POLICY, minLength: 24 })).status).toBe(200);

    const held = await signIn(ADMIN.username, ADMIN.password);
    expect(((await held.get("/api/me")).body as { requiredActions: unknown }).requiredActions).toEqual({ actions: ["changePassword"], fromGroups: ["Administrators"] });
    const blocked = await held.get("/api/admin/groups");
    expect(blocked.status).toBe(403);
    expect((blocked.body as { error: { code: string } }).error.code).toBe("action_required");
    expect((await held.get("/api/menu")).status).toBe(403);
    expect((await held.get("/api/me/password-policy")).status).toBe(200);

    const next = "a much longer passphrase for the boss 7";
    expect((await held.post("/api/me/password").send({ currentPassword: ADMIN.password, newPassword: next })).status).toBe(204);
    expect(((await held.get("/api/me")).body as { requiredActions: { actions: string[] } }).requiredActions.actions).toEqual([]);
    expect((await held.get("/api/admin/groups")).status).toBe(200);
    admin = held;
    expect((await admin.delete(`/api/admin/password-policy/groups/${administrators}`).send({})).status).toBe(204);
  });

  it("makes members of a group that requires two-factor sign-in set it up first", async () => {
    expect((await admin.put(`/api/admin/password-policy/groups/${id("staff")}`).send({ ...BASE_POLICY, requireMfa: true })).status).toBe(200);
    const created = await createUser("mira", "a long garden password 1");
    const miraId = (created.body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${id("staff")}/members/${miraId}`).send({})).status).toBe(204);

    const mira = await signIn("mira", "a long garden password 1");
    expect(((await mira.get("/api/me")).body as { requiredActions: unknown }).requiredActions).toEqual({ actions: ["setUpMfa"], fromGroups: ["staff"] });
    expect((await mira.get("/api/menu")).status).toBe(403);

    const enrollment = (await mira.post("/api/me/mfa/enrollment").send({})).body as { secret: string };
    expect((await mira.post("/api/me/mfa/confirmation").send({ code: await generate({ secret: enrollment.secret }) })).status).toBe(201);
    expect((await mira.get("/api/menu")).status).toBe(200);
  });
});
