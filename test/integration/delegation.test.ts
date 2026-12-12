/**
 * Purpose: Integration tests for "you can only give what you hold", on every database.
 * Responsibilities: A user with groups.manage (not a full administrator) can't grant, revoke or pass on
 *                   permissions they lack (through members, inheritance or sign-in provider mappings), can't
 *                   delete a group carrying them or take members or inheritance out of one, and can still do all of
 *                   it for permissions they hold. No change leaves the instance without an enabled Full administrator.
 * Dependencies: ../support/test-instance, ../support/test-databases
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const LEAD = { username: "lead", password: "staple kettle orbit" };

describe(`permission delegation on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let lead: supertest.Agent;
  const ids = new Map<string, string>();
  const id = (key: string): string => ids.get(key) ?? "";

  const createGroup = async (key: string, permissions: string[]): Promise<void> => {
    const created = await admin.post("/api/admin/groups").send({ key, name: key });
    ids.set(key, (created.body as { id: string }).id);
    for (const permission of permissions) {
      expect((await admin.put(`/api/admin/groups/${id(key)}/permissions/${permission}`).send({})).status).toBe(204);
    }
  };
  const expectRefused = (response: supertest.Response, missing: string): void => {
    expect(response.status).toBe(403);
    expect((response.body as { error: { message: string } }).error.message).toContain(missing);
  };

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    ids.set("administrators", groups.find((group) => group.key === "administrators")?.id ?? "");
    await createGroup("leads", ["groups.manage", "users.manage", "settings.manage"]);
    await createGroup("auditors", ["audit.read"]);
    await createGroup("ops", []);
    const created = await admin.post("/api/admin/users").send(LEAD);
    ids.set("lead", (created.body as { id: string }).id);
    const other = await admin.post("/api/admin/users").send({ username: "other", password: "velvet kettle orbit" });
    ids.set("other", (other.body as { id: string }).id);
    expect((await admin.put(`/api/admin/groups/${id("leads")}/members/${id("lead")}`).send({})).status).toBe(204);
    lead = instance.agent();
    expect((await lead.post("/api/auth/login").send(LEAD)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("grants and revokes only permissions the user holds", async () => {
    expectRefused(await lead.put(`/api/admin/groups/${id("ops")}/permissions/audit.read`).send({}), "Read the audit log (audit.read)");
    expectRefused(await lead.put(`/api/admin/groups/${id("ops")}/permissions/system.admin`).send({}), "system.admin");
    expect((await lead.put(`/api/admin/groups/${id("ops")}/permissions/users.manage`).send({})).status).toBe(204);
    expect((await lead.delete(`/api/admin/groups/${id("ops")}/permissions/users.manage`).send({})).status).toBe(204);
    expectRefused(await lead.delete(`/api/admin/groups/${id("auditors")}/permissions/audit.read`).send({}), "audit.read");
  });

  it("adds members only to groups whose permissions the user holds", async () => {
    expectRefused(await lead.put(`/api/admin/groups/${id("administrators")}/members/${id("lead")}`).send({}), "system.admin");
    expectRefused(await lead.put(`/api/admin/groups/${id("auditors")}/members/${id("other")}`).send({}), "audit.read");
    expect((await lead.put(`/api/admin/groups/${id("ops")}/members/${id("other")}`).send({})).status).toBe(204);
    expect((await lead.put(`/api/admin/groups/${id("leads")}/members/${id("other")}`).send({})).status).toBe(204);
  });

  it("adds inheritance only from groups whose permissions the user holds, counting what they inherit", async () => {
    expectRefused(await lead.put(`/api/admin/groups/${id("ops")}/parents/${id("auditors")}`).send({}), "audit.read");
    expectRefused(await lead.put(`/api/admin/groups/${id("ops")}/parents/${id("administrators")}`).send({}), "system.admin");
    // Auditors-plus carries audit.read only through inheritance.
    await createGroup("auditors-plus", []);
    expect((await admin.put(`/api/admin/groups/${id("auditors-plus")}/parents/${id("auditors")}`).send({})).status).toBe(204);
    expectRefused(await lead.put(`/api/admin/groups/${id("ops")}/parents/${id("auditors-plus")}`).send({}), "audit.read");
    expect((await lead.put(`/api/admin/groups/${id("ops")}/parents/${id("leads")}`).send({})).status).toBe(204);
  });

  it("deletes only groups whose permissions the user holds", async () => {
    expectRefused(await lead.delete(`/api/admin/groups/${id("auditors-plus")}`).send({}), "audit.read");
    await createGroup("scratch", []);
    expect((await lead.delete(`/api/admin/groups/${id("scratch")}`).send({})).status).toBe(204);
  });

  it("maps sign-in provider groups only to groups whose permissions the user holds", async () => {
    const provider = await admin.post("/api/admin/oidc-providers").send({
      slug: "corp", displayName: "Corp", issuer: "https://idp.invalid", clientId: "x",
      scopes: "openid", groupsClaim: "groups", usernameClaim: "preferred_username", enabled: false, allowInsecureHttp: false,
    });
    const providerId = (provider.body as { id: string }).id;
    const url = `/api/admin/oidc-providers/${providerId}/mappings`;
    expectRefused(await lead.put(url).send({ mappings: [{ externalGroup: "corp-admins", groupId: id("administrators") }] }), "system.admin");
    expect((await lead.put(url).send({ mappings: [{ externalGroup: "corp-ops", groupId: id("ops") }] })).status).toBe(204);
    // An admin adds a mapping the lead couldn't; the lead can still edit their own mapping but not remove the admin's.
    const both = [{ externalGroup: "corp-ops", groupId: id("ops") }, { externalGroup: "corp-audit", groupId: id("auditors") }];
    expect((await admin.put(url).send({ mappings: both })).status).toBe(204);
    expectRefused(await lead.put(url).send({ mappings: [{ externalGroup: "corp-ops", groupId: id("ops") }] }), "audit.read");
    expect((await lead.put(url).send({ mappings: [...both, { externalGroup: "corp-leads", groupId: id("leads") }] })).status).toBe(204);
  });

  it("removes members and inheritance only from groups whose permissions the user holds", async () => {
    // Before the full administrator adds "other" to Administrators below, the lead can't take the admin out of it.
    const adminId = (((await admin.get("/api/me")).body) as { principal: { id: string } }).principal.id;
    expectRefused(await lead.delete(`/api/admin/groups/${id("administrators")}/members/${adminId}`).send({}), "system.admin");
    expectRefused(await lead.delete(`/api/admin/groups/${id("auditors")}/members/${id("other")}`).send({}), "audit.read");
    expect((await lead.delete(`/api/admin/groups/${id("ops")}/members/${id("other")}`).send({})).status).toBe(204);
    await createGroup("admins-too", []);
    expect((await admin.put(`/api/admin/groups/${id("admins-too")}/parents/${id("administrators")}`).send({})).status).toBe(204);
    expectRefused(await lead.delete(`/api/admin/groups/${id("admins-too")}/parents/${id("administrators")}`).send({}), "system.admin");
    expect((await admin.delete(`/api/admin/groups/${id("admins-too")}/parents/${id("administrators")}`).send({})).status).toBe(204);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; members: { userId: string }[] }[];
    expect(groups.find((group) => group.id === id("administrators"))?.members.map((member) => member.userId)).toEqual([adminId]);
  });

  it("never leaves the instance without a Full administrator", async () => {
    const adminId = (((await admin.get("/api/me")).body) as { principal: { id: string } }).principal.id;
    const lastAdmin = (response: supertest.Response): void => {
      expect(response.status, JSON.stringify(response.body)).toBe(409);
      expect((response.body as { error: { message: string } }).error.message).toContain("no Full administrator");
    };
    lastAdmin(await admin.delete(`/api/admin/groups/${id("administrators")}/members/${adminId}`).send({}));
    lastAdmin(await admin.delete(`/api/admin/groups/${id("administrators")}/permissions/system.admin`).send({}));
    // Through inheritance: the admin is an administrator only through "admin-path", which can't then lose the link.
    await createGroup("admin-path", []);
    expect((await admin.put(`/api/admin/groups/${id("admin-path")}/parents/${id("administrators")}`).send({})).status).toBe(204);
    expect((await admin.put(`/api/admin/groups/${id("admin-path")}/members/${adminId}`).send({})).status).toBe(204);
    expect((await admin.delete(`/api/admin/groups/${id("administrators")}/members/${adminId}`).send({})).status).toBe(204);
    lastAdmin(await admin.delete(`/api/admin/groups/${id("admin-path")}/parents/${id("administrators")}`).send({}));
    lastAdmin(await admin.delete(`/api/admin/groups/${id("admin-path")}`).send({}));
    expect((await admin.put(`/api/admin/groups/${id("administrators")}/members/${adminId}`).send({})).status).toBe(204);
    expect((await admin.delete(`/api/admin/groups/${id("admin-path")}`).send({})).status).toBe(204);
    // A disabled administrator doesn't count; an enabled one lets the other step down.
    const second = (await admin.post("/api/admin/users").send({ username: "second", password: "amber kettle orbit" })).body as { id: string };
    expect((await admin.put(`/api/admin/groups/${id("administrators")}/members/${second.id}`).send({})).status).toBe(204);
    expect((await admin.patch(`/api/admin/users/${second.id}`).send({ disabled: true })).status).toBe(204);
    lastAdmin(await admin.delete(`/api/admin/groups/${id("administrators")}/members/${adminId}`).send({}));
    expect((await admin.patch(`/api/admin/users/${second.id}`).send({ disabled: false })).status).toBe(204);
    const seconded = instance.agent();
    expect((await seconded.post("/api/auth/login").send({ username: "second", password: "amber kettle orbit" })).status).toBe(200);
    expect((await seconded.delete(`/api/admin/groups/${id("administrators")}/members/${second.id}`).send({})).status).toBe(204);
    lastAdmin(await admin.delete(`/api/admin/groups/${id("administrators")}/members/${adminId}`).send({}));
  });

  it("lets a full administrator do all of it", async () => {
    expect((await admin.put(`/api/admin/groups/${id("ops")}/permissions/audit.read`).send({})).status).toBe(204);
    expect((await admin.put(`/api/admin/groups/${id("administrators")}/members/${id("other")}`).send({})).status).toBe(204);
  });

  it("grants Reset passwords with Manage users by default, and lets it be removed on its own", async () => {
    await createGroup("helpdesk", ["users.manage"]);
    const permissionsOf = async (): Promise<string[]> => ((await admin.get("/api/admin/groups")).body as { id: string; permissions: string[] }[]).find((group) => group.id === id("helpdesk"))?.permissions ?? [];
    expect(await permissionsOf()).toEqual(["users.manage", "users.manage.passwords"]);

    const desk = await admin.post("/api/admin/users").send({ username: "desk", password: "copper lantern meadow" });
    expect((await admin.put(`/api/admin/groups/${id("helpdesk")}/members/${(desk.body as { id: string }).id}`).send({})).status).toBe(204);
    const helper = instance.agent();
    expect((await helper.post("/api/auth/login").send({ username: "desk", password: "copper lantern meadow" })).status).toBe(200);
    // A user with no permissions, so only Reset passwords is in question (changing "other", an administrator by now, needs everything).
    const plain = ((await admin.post("/api/admin/users").send({ username: "plain", password: "copper lantern orbit" })).body as { id: string }).id;
    expect((await helper.put(`/api/admin/users/${plain}/password`).send({ password: "brand new kettle orbit" })).status).toBe(204);

    expect((await admin.delete(`/api/admin/groups/${id("helpdesk")}/permissions/users.manage.passwords`).send({})).status).toBe(204);
    expect(await permissionsOf()).toEqual(["users.manage"]);
    expect((await helper.put(`/api/admin/users/${plain}/password`).send({ password: "another brand new orbit" })).status).toBe(403);
    expect((await helper.delete(`/api/admin/users/${plain}/mfa`).send({})).status).toBe(403);
    expect((await helper.get("/api/admin/users")).status).toBe(200);
    expect(((await helper.get("/api/me")).body as { permissions: string[] }).permissions).toEqual(["users.manage"]);
  });

  it("refuses a refinement without its parent, and removes refinements with the parent", async () => {
    await createGroup("bare", []);
    expect((await admin.put(`/api/admin/groups/${id("bare")}/permissions/users.manage.passwords`).send({})).status).toBe(409);
    expect((await admin.put(`/api/admin/groups/${id("bare")}/permissions/users.manage`).send({})).status).toBe(204);
    expect((await admin.delete(`/api/admin/groups/${id("bare")}/permissions/users.manage`).send({})).status).toBe(204);
    const bare = ((await admin.get("/api/admin/groups")).body as { id: string; permissions: string[] }[]).find((group) => group.id === id("bare"));
    expect(bare?.permissions).toEqual([]);
  });

  it("doesn't hand out Reset passwords with Manage users when the granter lacks it", async () => {
    // The leads group got users.manage.passwords along with users.manage; take it away from them.
    expect((await admin.delete(`/api/admin/groups/${id("leads")}/permissions/users.manage.passwords`).send({})).status).toBe(204);
    await createGroup("juniors", []);
    expect((await lead.put(`/api/admin/groups/${id("juniors")}/permissions/users.manage`).send({})).status).toBe(204);
    const juniors = ((await admin.get("/api/admin/groups")).body as { id: string; permissions: string[] }[]).find((group) => group.id === id("juniors"));
    expect(juniors?.permissions).toEqual(["users.manage"]);
  });
});
