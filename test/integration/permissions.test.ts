/**
 * Purpose: Integration tests for the group DAG and permission resolution over HTTP.
 * Responsibilities: Cycle rejection (self, direct, indirect, concurrent), diamond inheritance, cache refresh
 *                   after graph and membership changes, and explain paths.
 * Dependencies: ../support/test-instance, ../support/test-databases
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const MEMBER = { username: "member", password: "another horse battery" };

describe(`permission graph on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let member: supertest.Agent;
  let memberId: string;

  const createGroup = async (key: string): Promise<string> => {
    const created = await admin.post("/api/admin/groups").send({ key, name: key });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return (created.body as { id: string }).id;
  };
  const link = async (child: string, parent: string): Promise<number> => (await admin.put(`/api/admin/groups/${child}/parents/${parent}`).send({})).status;

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const created = await admin.post("/api/admin/users").send(MEMBER);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    memberId = (created.body as { id: string }).id;
    member = instance.agent();
    expect((await member.post("/api/auth/login").send(MEMBER)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("rejects self-edges, direct cycles and indirect cycles", async () => {
    const a = await createGroup("cycle-a");
    const b = await createGroup("cycle-b");
    const c = await createGroup("cycle-c");
    expect(await link(a, a)).toBe(409);
    expect(await link(a, b)).toBe(204);
    expect(await link(b, a)).toBe(409);
    expect(await link(b, c)).toBe(204);
    expect(await link(c, a)).toBe(409);
  });

  it("lets exactly one of two concurrent edits that together form a cycle succeed", async () => {
    for (let round = 0; round < 5; round += 1) {
      const x = await createGroup(`race-x-${String(round)}`);
      const y = await createGroup(`race-y-${String(round)}`);
      const statuses = await Promise.all([link(x, y), link(y, x)]);
      expect(statuses.sort()).toEqual([204, 409]);
    }
  });

  it("inherits through a diamond and refreshes after graph and membership changes", async () => {
    const top = await createGroup("diamond-top");
    const left = await createGroup("diamond-left");
    const right = await createGroup("diamond-right");
    const bottom = await createGroup("diamond-bottom");
    expect((await admin.put(`/api/admin/groups/${top}/permissions/audit.read`).send({})).status).toBe(204);
    expect(await link(left, top)).toBe(204);
    expect(await link(right, top)).toBe(204);
    expect(await link(bottom, left)).toBe(204);
    expect(await link(bottom, right)).toBe(204);

    expect((await member.get("/api/admin/audit")).status).toBe(403);
    expect((await admin.put(`/api/admin/groups/${bottom}/members/${memberId}`).send({})).status).toBe(204);
    expect((await member.get("/api/admin/audit")).status).toBe(200);
    expect((await member.get("/api/me")).body).toMatchObject({ permissions: ["audit.read"] });

    const explained = await admin.get(`/api/admin/users/${memberId}/explain`).query({ permission: "audit.read" });
    expect(explained.status).toBe(200);
    const paths = (explained.body as { granted: boolean; paths: { groups: { name: string }[]; membership: string }[] });
    expect(paths.granted).toBe(true);
    // One shortest path per grant: either side of the diamond.
    expect(paths.paths).toHaveLength(1);
    expect([["diamond-bottom", "diamond-left", "diamond-top"], ["diamond-bottom", "diamond-right", "diamond-top"]])
      .toContainEqual(paths.paths[0]?.groups.map((group) => group.name));
    expect(paths.paths.every((path) => path.membership === "local")).toBe(true);

    // One side of the diamond still connects; removing both cuts the grant (and the cache must notice).
    expect((await admin.delete(`/api/admin/groups/${bottom}/parents/${left}`).send({})).status).toBe(204);
    expect((await member.get("/api/admin/audit")).status).toBe(200);
    expect((await admin.delete(`/api/admin/groups/${bottom}/parents/${right}`).send({})).status).toBe(204);
    expect((await member.get("/api/admin/audit")).status).toBe(403);

    expect(await link(bottom, right)).toBe(204);
    expect((await member.get("/api/admin/audit")).status).toBe(200);
    expect((await admin.delete(`/api/admin/groups/${bottom}/members/${memberId}`).send({})).status).toBe(204);
    expect((await member.get("/api/admin/audit")).status).toBe(403);
  });

  it("explains a denied permission with no paths", async () => {
    const explained = await admin.get(`/api/admin/users/${memberId}/explain`).query({ permission: "settings.manage" });
    expect(explained.body).toEqual({ permission: "settings.manage", granted: false, paths: [] });
  });

  it("applies grants to the guest group to signed-out visitors only", async () => {
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const guest = groups.find((group) => group.key === "guest");
    expect(guest).toBeDefined();
    expect((await instance.agent().get("/api/admin/audit")).status).toBe(401);
    expect((await admin.put(`/api/admin/groups/${guest?.id ?? ""}/permissions/audit.read`).send({})).status).toBe(204);
    expect((await instance.agent().get("/api/admin/audit")).status).toBe(200);
    // A signed-in user is not a guest, so Guest's grants don't reach them.
    expect((await member.get("/api/admin/audit")).status).toBe(403);
    expect((await admin.delete(`/api/admin/groups/${guest?.id ?? ""}/permissions/audit.read`).send({})).status).toBe(204);
    expect((await instance.agent().get("/api/admin/audit")).status).toBe(401);
  });

  it("keeps Guest out of inheritance, memberships and IdP mappings", async () => {
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const guestId = groups.find((group) => group.key === "guest")?.id ?? "";
    const other = await createGroup("guest-neighbour");
    expect(await link(other, guestId)).toBe(409);
    expect(await link(guestId, other)).toBe(409);
    expect((await admin.put(`/api/admin/groups/${guestId}/members/${memberId}`).send({})).status).toBe(409);
    const provider = await admin.post("/api/admin/oidc-providers").send({
      slug: "guest-map", displayName: "Guest map", issuer: "https://idp.invalid", clientId: "x",
      scopes: "openid", groupsClaim: "groups", usernameClaim: "preferred_username", enabled: false, allowInsecureHttp: false,
    });
    expect(provider.status, JSON.stringify(provider.body)).toBe(201);
    const providerId = (provider.body as { id: string }).id;
    const mapped = await admin.put(`/api/admin/oidc-providers/${providerId}/mappings`).send({ mappings: [{ externalGroup: "everyone", groupId: guestId }] });
    expect(mapped.status).toBe(400);
  });

  it("refuses graph changes to users without groups.manage", async () => {
    expect((await member.get("/api/admin/groups")).status).toBe(403);
    expect((await instance.agent().get("/api/admin/groups")).status).toBe(401);
  });
});
