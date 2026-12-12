/**
 * Purpose: Integration tests for "changing a user needs every permission they hold", on every database.
 * Responsibilities: A helpdesk user with users.manage (and Reset passwords) can't take over or lock out a Full
 *                   administrator: linking their own sign-in provider account to the admin, merging their single
 *                   sign-on user into the admin, changing the admin's email, password or two-factor sign-in,
 *                   unlinking, disabling or deleting them are all refused, and signing in afterwards doesn't reach
 *                   the admin. The helper can still do all of it to users whose permissions they hold, and a Full
 *                   administrator can do it to anyone. The users list says whom the viewer can't change (locked).
 * Dependencies: node:http, supertest, ../support/fake-idp, ../support/test-instance, ../support/test-databases
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeIdp } from "../support/fake-idp.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const DESK = { username: "desk", password: "copper lantern meadow" };
const SLUG = "fake";

describe(`changing users within what you hold on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let server: Server;
  let baseUrl = "";
  let idp: FakeIdp;
  let admin: supertest.Agent;
  let desk: supertest.Agent;
  let adminId = "";
  let providerId = "";
  let helpdeskId = "";

  const browser = (): supertest.Agent => supertest.agent(baseUrl);
  const meOf = async (client: supertest.Agent): Promise<{ principal: { kind: string; id?: string; username?: string }; permissions: string[] }> =>
    (await client.get("/api/me")).body as { principal: { kind: string; id?: string; username?: string }; permissions: string[] };
  /** Signs in at the fake IdP as `sub` and returns the browser. */
  const signInAs = async (sub: string): Promise<supertest.Agent> => {
    idp.currentUser = idp.users.get(sub);
    const client = browser();
    const started = await client.get(`/api/auth/oidc/${SLUG}/start`).query({ returnTo: "/" });
    expect(started.status, JSON.stringify(started.body)).toBe(302);
    const callback = await idp.authorize(String(started.headers["location"]));
    expect((await client.get(`${callback.pathname}${callback.search}`)).status).toBe(302);
    return client;
  };
  const createLocal = async (username: string): Promise<string> => {
    const created = await admin.post("/api/admin/users").send({ username, password: "velvet kettle orbit" });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return (created.body as { id: string }).id;
  };
  const expectRefused = (response: supertest.Response): void => {
    expect(response.status, JSON.stringify(response.body)).toBe(403);
    expect((response.body as { error: { message: string } }).error.message).toContain("system.admin");
  };

  beforeAll(async () => {
    idp = await FakeIdp.start();
    idp.addUser({ sub: "sub-mallory", preferredUsername: "mallory", email: "mallory@example.test", groups: [] });
    idp.addUser({ sub: "sub-mallory-2", preferredUsername: "mallory2", email: "mallory2@example.test", groups: [] });
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    server = createServer(instance.server.host.requestListener);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

    admin = browser();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    adminId = (await meOf(admin)).principal.id ?? "";
    const provider = await admin.post("/api/admin/oidc-providers").send({
      slug: SLUG, displayName: "Fake IdP", issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureHttp: true,
    });
    expect(provider.status, JSON.stringify(provider.body)).toBe(201);
    providerId = (provider.body as { id: string }).id;
    expect((await admin.put("/api/admin/identity-mode").send({ mode: "combined" })).status).toBe(204);

    helpdeskId = ((await admin.post("/api/admin/groups").send({ key: "helpdesk", name: "Helpdesk" })).body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${helpdeskId}/permissions/users.manage`).send({})).status).toBe(204);
    const deskId = ((await admin.post("/api/admin/users").send(DESK)).body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${helpdeskId}/members/${deskId}`).send({})).status).toBe(204);
    desk = browser();
    expect((await desk.post("/api/auth/login").send(DESK)).status).toBe(200);
    expect((await meOf(desk)).permissions).toEqual(["users.manage", "users.manage.passwords"]);
  });

  afterAll(async () => {
    await new Promise<void>((resolveClose) => server.close(() => { resolveClose(); }));
    await instance.stop();
    await idp.stop();
    await database.dispose();
  });

  it("refuses linking the helper's own provider account to a Full administrator", async () => {
    expectRefused(await desk.post(`/api/admin/users/${adminId}/identities`).send({ providerId, subject: "sub-mallory" }));
    // Signing in with that account makes a new, powerless user instead of reaching the admin.
    const mallory = await signInAs("sub-mallory");
    const me = await meOf(mallory);
    expect(me.principal).toMatchObject({ kind: "user", username: "mallory" });
    expect(me.principal.id).not.toBe(adminId);
    expect(me.permissions).toEqual([]);
  });

  it("refuses merging the helper's single sign-on user into a Full administrator", async () => {
    const before = await signInAs("sub-mallory-2");
    const malloryId = (await meOf(before)).principal.id ?? "";
    expectRefused(await desk.post(`/api/admin/users/${malloryId}/merge`).send({ intoUserId: adminId }));
    const after = await signInAs("sub-mallory-2");
    expect((await meOf(after)).principal.id).toBe(malloryId);
    expect((await meOf(after)).permissions).toEqual([]);
  });

  it("refuses changing, disabling, deleting or resetting a Full administrator", async () => {
    expectRefused(await desk.patch(`/api/admin/users/${adminId}`).send({ email: "mallory@example.test" }));
    expectRefused(await desk.patch(`/api/admin/users/${adminId}`).send({ displayName: "Not the admin" }));
    expectRefused(await desk.patch(`/api/admin/users/${adminId}`).send({ disabled: true }));
    expectRefused(await desk.put(`/api/admin/users/${adminId}/password`).send({ password: "brand new kettle orbit" }));
    expectRefused(await desk.delete(`/api/admin/users/${adminId}/mfa`).send({}));
    expectRefused(await desk.delete(`/api/admin/users/${adminId}/identities/00000000-0000-4000-8000-000000000000`).send({}));
    expectRefused(await desk.delete(`/api/admin/users/${adminId}`).send({}));
    // Nothing changed: the admin still signs in with their password and holds everything.
    const again = browser();
    expect((await again.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await meOf(again)).principal).toMatchObject({ id: adminId, username: "admin" });
    const users = (await admin.get("/api/admin/users")).body as { id: string; email: string | null; disabled: boolean; displayName: string }[];
    expect(users.find((user) => user.id === adminId)).toMatchObject({ email: null, disabled: false, displayName: "admin" });
  });

  it("refuses changing a user who holds any permission the helper lacks", async () => {
    const auditors = ((await admin.post("/api/admin/groups").send({ key: "auditors", name: "Auditors" })).body as { id: string }).id;
    expect((await admin.put(`/api/admin/groups/${auditors}/permissions/audit.read`).send({})).status).toBe(204);
    const auditor = await createLocal("auditor");
    expect((await admin.put(`/api/admin/groups/${auditors}/members/${auditor}`).send({})).status).toBe(204);
    const refused = await desk.patch(`/api/admin/users/${auditor}`).send({ disabled: true });
    expect(refused.status).toBe(403);
    expect((refused.body as { error: { message: string } }).error.message).toContain("audit.read");
  });

  it("lets the helper change users whose permissions they hold", async () => {
    const plain = await createLocal("plain");
    const peer = await createLocal("peer");
    expect((await admin.put(`/api/admin/groups/${helpdeskId}/members/${peer}`).send({})).status).toBe(204);
    // The list tells the helper whom they can't change, and what they'd need, so the Users page can lock it.
    const locked = async (viewer: supertest.Agent): Promise<Record<string, readonly string[]>> =>
      Object.fromEntries(((await viewer.get("/api/admin/users")).body as { username: string; locked: string[] }[]).map((user) => [user.username, user.locked]));
    expect(await locked(desk)).toMatchObject({ admin: ["system.admin"], auditor: ["audit.read"], plain: [], peer: [], desk: [] });
    expect(Object.values(await locked(admin)).every((missing) => missing.length === 0)).toBe(true);
    for (const target of [plain, peer]) {
      expect((await desk.patch(`/api/admin/users/${target}`).send({ email: `${target}@example.test`, disabled: true })).status).toBe(204);
      expect((await desk.put(`/api/admin/users/${target}/password`).send({ password: "brand new kettle orbit" })).status).toBe(204);
      expect((await desk.delete(`/api/admin/users/${target}/mfa`).send({})).status).toBe(204);
    }
    expect((await desk.post(`/api/admin/users/${plain}/identities`).send({ providerId, subject: "sub-plain" })).status).toBe(204);
    expect((await desk.delete(`/api/admin/users/${peer}`).send({})).status).toBe(204);
  });

  it("lets a Full administrator change anyone", async () => {
    const other = await createLocal("other-admin");
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const administrators = groups.find((group) => group.key === "administrators")?.id ?? "";
    expect((await admin.put(`/api/admin/groups/${administrators}/members/${other}`).send({})).status).toBe(204);
    expect((await admin.post(`/api/admin/users/${other}/identities`).send({ providerId, subject: "sub-other-admin" })).status).toBe(204);
    expect((await admin.patch(`/api/admin/users/${other}`).send({ disabled: true })).status).toBe(204);
    expect((await admin.delete(`/api/admin/users/${other}`).send({})).status).toBe(204);
  });
});
