/**
 * Purpose: Integration tests for widgets' shared storage on every database: everyone who sees the widget reads it
 *          (visitors too), only those who may change data write it, the manifest's size holds, the start-up payload
 *          says who may do what, and an admin sees its use and clears it (audited).
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases, ../support/widget-packages
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { packageBase64, writerManifest } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const BOB = { username: "bob", password: "lantern meadow quartz" };

function manifest(): Record<string, unknown> {
  // A widget that only keeps a list: no services at all.
  return { ...writerManifest(), id: "chores", title: "Chores", services: {}, settings: [], actions: [], sharedStorage: { size: 2048, purpose: "The household's chore list." } };
}

describe(`shared storage on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let ann: supertest.Agent;
  let bob: supertest.Agent;
  let widget = "";

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    await admin.post("/api/auth/login").send(ADMIN).expect(200);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string | null }[];
    const guest = groups.find((group) => group.key === "guest")?.id ?? "";
    const parents = ((await admin.post("/api/admin/groups").send({ key: "parents", name: "Parents" })).body as { id: string }).id;
    const kids = ((await admin.post("/api/admin/groups").send({ key: "kids", name: "Kids" })).body as { id: string }).id;
    for (const [user, group] of [[ANN, parents], [BOB, kids]] as const) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      await admin.put(`/api/admin/groups/${group}/members/${created.id}`).send({}).expect(204);
    }
    await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest()) }).expect(201);
    await admin.put("/api/admin/widget-packages/chores").send({ enabled: true }).expect(204);
    const created = await admin.post("/api/admin/widgets").send({ type: "chores", title: "Chores", allowGroups: [parents, kids, guest], writeGroups: [parents], settings: {} });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
    ann = instance.agent();
    await ann.post("/api/auth/login").send(ANN).expect(200);
    bob = instance.agent();
    await bob.post("/api/auth/login").send(BOB).expect(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  const at = (key: string): string => `/api/widgets/${widget}/shared-storage/${key}`;

  it("tells each viewer whether they may write", async () => {
    expect(((await ann.get(`/api/widgets/${widget}/start`)).body as { sharedStorage?: string }).sharedStorage).toBe("write");
    expect(((await bob.get(`/api/widgets/${widget}/start`)).body as { sharedStorage?: string }).sharedStorage).toBe("read");
    expect(((await instance.agent().get(`/api/widgets/${widget}/start`)).body as { sharedStorage?: string }).sharedStorage).toBe("read");
  });

  it("lets those who may change data write, and everyone who sees it read", async () => {
    await ann.put(at("list")).send({ value: ["dishes", "laundry"] }).expect(204);
    expect((await bob.get(at("list"))).body).toEqual({ found: true, value: ["dishes", "laundry"] });
    expect((await instance.agent().get(at("list"))).body).toEqual({ found: true, value: ["dishes", "laundry"] });
    expect((await bob.get(at("missing"))).body).toEqual({ found: false });
    await bob.put(at("list")).send({ value: [] }).expect(403);
    await bob.delete(at("list")).send({}).expect(403);
    await instance.agent().put(at("list")).send({ value: [] }).expect(403);
    const keys = (await bob.get(`/api/widgets/${widget}/shared-storage`)).body as { keys: string[]; used: number; size: number };
    expect(keys.keys).toEqual(["list"]);
    expect(keys.size).toBe(2048);
  });

  it("keeps within the manifest's size, and always lets a value shrink or go", async () => {
    const refused = await ann.put(at("big")).send({ value: "x".repeat(3000) });
    expect(refused.status).toBe(409);
    expect((refused.body as { error: { code: string } }).error.code).toBe("storage_full");
    await ann.put(at("list")).send({ value: ["dishes"] }).expect(204);
    await ann.delete(at("list")).send({}).expect(204);
    expect((await ann.get(at("list"))).body).toEqual({ found: false });
  });

  it("refuses bad keys", async () => {
    await ann.get(`/api/widgets/${widget}/shared-storage/bad%20key`).expect(400);
  });

  it("shows an admin its use, and clears it (audited)", async () => {
    await ann.put(at("a")).send({ value: 1 }).expect(204);
    const usage = (await admin.get(`/api/admin/widgets/${widget}/shared-storage`)).body as { used: number; size: number };
    expect(usage.used).toBeGreaterThan(0);
    expect(usage.size).toBe(2048);
    expect((await admin.delete(`/api/admin/widgets/${widget}/shared-storage`).send({})).body).toEqual({ removed: 1 });
    expect((await bob.get(at("a"))).body).toEqual({ found: false });
    const audit = (await admin.get("/api/admin/audit")).body as { action: string }[];
    expect(audit.map((entry) => entry.action)).toContain("widget.sharedStorageClear");
  });
});
