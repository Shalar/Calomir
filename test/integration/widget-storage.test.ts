/**
 * Purpose: Integration tests for widgets' per-user storage and its limits, on every database.
 * Responsibilities: The manifest's recommendation is the default per-user cap and the total starts unlimited; each
 *                   viewer sees only their own values; going over the per-user cap or the total cap refuses the write
 *                   and keeps everything (others unaffected by one user's cap); lowered caps delete nothing, refuse
 *                   growth and allow shrinking and removing; writes racing each other never pass a cap; guests and
 *                   widgets without storage get none; admins see usage and clear it (audited); deleting a user or the
 *                   widget deletes the data.
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases, ../support/widget-packages
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ALICE = { username: "alice", password: "velvet kettle orbit" };
const BOB = { username: "bob", password: "staple kettle orbit" };

/** What a value counts for: key and JSON in UTF-8 bytes, plus the fixed 64-byte overhead. */
const sizeOf = (key: string, value: unknown): number => Buffer.byteLength(key) + Buffer.byteLength(JSON.stringify(value)) + 64;

function manifest(id: string, storage: boolean): Record<string, unknown> {
  return {
    sdk: 1, id, version: "1.0.0", title: id, description: "Test widget.", ui: { entry: "index.html" }, services: {}, settings: [], actions: [],
    ...(storage ? { storage: { perUser: 2048, purpose: "Your notes" } } : {}),
  };
}

describe(`widget storage on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let alice: supertest.Agent;
  let bob: supertest.Agent;
  let team = "";
  let bobId = "";
  let notes = "";
  let plain = "";

  const widgetOf = async (id: string): Promise<{ version: number; storagePerUser: number | null; storageTotal: number | null }> =>
    ((await admin.get("/api/admin/widgets")).body as { id: string; version: number; storagePerUser: number | null; storageTotal: number | null }[]).find((widget) => widget.id === id) ?? { version: 0, storagePerUser: null, storageTotal: null };
  const caps = async (widget: string, change: { storagePerUser?: number; storageTotal?: number | null }): Promise<number> =>
    (await admin.put(`/api/admin/widgets/${widget}`).send({ version: (await widgetOf(widget)).version, ...change })).status;
  const put = (agent: supertest.Agent, key: string, value: unknown, widget = notes): supertest.Test => agent.put(`/api/widgets/${widget}/storage/${key}`).send({ value });
  const get = async (agent: supertest.Agent, key: string, widget = notes): Promise<unknown> => (await agent.get(`/api/widgets/${widget}/storage/${key}`)).body;
  const usage = async (widget = notes): Promise<{ used: number; users: { userId: string; used: number }[] }> => (await admin.get(`/api/admin/widgets/${widget}/storage`)).body as { used: number; users: { userId: string; used: number }[] };

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    team = ((await admin.post("/api/admin/groups").send({ key: "team", name: "Team" })).body as { id: string }).id;
    for (const user of [ALICE, BOB]) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      expect((await admin.put(`/api/admin/groups/${team}/members/${created.id}`).send({})).status).toBe(204);
      if (user === BOB) {
        bobId = created.id;
      }
    }
    for (const id of ["notes", "plain"]) {
      expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest(id, id === "notes")) })).status).toBe(201);
      expect((await admin.put(`/api/admin/widget-packages/${id}`).send({ enabled: true })).status).toBe(204);
    }
    notes = ((await admin.post("/api/admin/widgets").send({ type: "notes", title: "Notes", settings: {}, allowGroups: [team] })).body as { id: string }).id;
    plain = ((await admin.post("/api/admin/widgets").send({ type: "plain", title: "Plain", settings: {}, allowGroups: [team] })).body as { id: string }).id;
    alice = instance.agent();
    bob = instance.agent();
    expect((await alice.post("/api/auth/login").send(ALICE)).status).toBe(200);
    expect((await bob.post("/api/auth/login").send(BOB)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("starts at the manifest's recommendation per user and unlimited in total, only for widgets with storage", async () => {
    expect(await widgetOf(notes)).toMatchObject({ storagePerUser: 2048, storageTotal: null });
    expect(await widgetOf(plain)).toMatchObject({ storagePerUser: null, storageTotal: null });
    expect(((await alice.get(`/api/widgets/${notes}/start`)).body as { storage: boolean }).storage).toBe(true);
    expect(((await alice.get(`/api/widgets/${plain}/start`)).body as { storage: boolean }).storage).toBe(false);
    expect((await put(alice, "a", 1, plain)).status).toBe(403);
    expect(await caps(plain, { storagePerUser: 100 })).toBe(400);
  });

  it("keeps each viewer's values to themselves", async () => {
    expect((await put(alice, "note.1", { text: "milk", done: false })).status).toBe(204);
    expect((await put(alice, "nothing", null)).status).toBe(204);
    expect(await get(alice, "note.1")).toEqual({ found: true, value: { text: "milk", done: false } });
    expect(await get(alice, "nothing")).toEqual({ found: true, value: null });
    expect(await get(bob, "note.1")).toEqual({ found: false });
    expect(((await alice.get(`/api/widgets/${notes}/storage`)).body as { keys: string[] }).keys).toEqual(["note.1", "nothing"]);
    expect(((await bob.get(`/api/widgets/${notes}/storage`)).body as { keys: string[] }).keys).toEqual([]);
    expect((await put(alice, "bad key!", 1)).status).toBe(400);
    expect((await alice.delete(`/api/widgets/${notes}/storage/nothing`).send({})).status).toBe(204);
    expect(await get(alice, "nothing")).toEqual({ found: false });
    const stranger = instance.agent();
    expect((await stranger.get(`/api/widgets/${notes}/storage`)).status).toBe(404);
    expect((await stranger.put(`/api/widgets/${notes}/storage/x`).send({ value: 1 })).status).toBe(404);
  });

  it("refuses a write over the per-user cap, keeps everything, and leaves other users alone", async () => {
    expect((await admin.delete(`/api/admin/widgets/${notes}/storage`).send({})).status).toBe(200);
    expect(await caps(notes, { storagePerUser: 1000 })).toBe(204);
    const value = "x".repeat(500);
    expect((await put(alice, "one", value)).status).toBe(204);
    const over = await put(alice, "two", value);
    expect(over.status).toBe(409);
    expect((over.body as { error: { code: string; message: string } }).error).toMatchObject({ code: "storage_full" });
    expect((over.body as { error: { message: string } }).error.message).toContain("for you is full");
    expect(await get(alice, "one")).toEqual({ found: true, value });
    expect(await get(alice, "two")).toEqual({ found: false });
    expect((await put(bob, "two", value)).status).toBe(204);
    // Replacing a value with one of the same size, or a smaller one, still works at the cap.
    expect((await put(alice, "one", "y".repeat(500))).status).toBe(204);
    expect((await put(alice, "one", "small")).status).toBe(204);
  });

  it("refuses growth over the total cap for everyone, while removing and shrinking still work", async () => {
    expect((await admin.delete(`/api/admin/widgets/${notes}/storage`).send({})).status).toBe(200);
    expect(await caps(notes, { storagePerUser: 4000, storageTotal: 1500 })).toBe(204);
    const value = "x".repeat(600);
    expect((await put(alice, "a", value)).status).toBe(204);
    expect((await put(bob, "b", value)).status).toBe(204);
    expect((await usage()).used).toBe(sizeOf("a", value) + sizeOf("b", value));
    const over = await put(alice, "c", value);
    expect(over.status).toBe(409);
    expect((over.body as { error: { message: string } }).error.message).toContain("full for everyone");
    // 667 + 867 bytes would pass the 1500 cap.
    expect((await put(bob, "b", "y".repeat(800))).status).toBe(409);
    expect((await put(bob, "b", "short")).status).toBe(204);
    expect((await put(alice, "c", value)).status).toBe(204);
    expect((await alice.delete(`/api/widgets/${notes}/storage/a`).send({})).status).toBe(204);
    expect((await usage()).used).toBe(sizeOf("b", "short") + sizeOf("c", value));
  });

  it("deletes nothing when a cap is lowered below use: reads work, growth is refused, shrinking and removing work", async () => {
    expect((await admin.delete(`/api/admin/widgets/${notes}/storage`).send({})).status).toBe(200);
    expect(await caps(notes, { storagePerUser: 4000, storageTotal: null })).toBe(204);
    const value = "x".repeat(800);
    expect((await put(alice, "big", value)).status).toBe(204);
    expect((await put(alice, "other", "o".repeat(100))).status).toBe(204);
    const before = (await usage()).used;
    expect(await caps(notes, { storagePerUser: 200, storageTotal: 300 })).toBe(204);
    expect((await usage()).used).toBe(before);
    expect(await get(alice, "big")).toEqual({ found: true, value });
    expect((await put(alice, "new", 1)).status).toBe(409);
    expect((await put(alice, "big", "x".repeat(900))).status).toBe(409);
    expect((await put(alice, "big", "x".repeat(10))).status).toBe(204);
    expect((await alice.delete(`/api/widgets/${notes}/storage/other`).send({})).status).toBe(204);
    expect((await usage()).used).toBe(sizeOf("big", "x".repeat(10)));
  });

  it("never lets writes racing each other pass a cap together", async () => {
    expect((await admin.delete(`/api/admin/widgets/${notes}/storage`).send({})).status).toBe(200);
    const value = "r".repeat(200);
    const each = sizeOf("k00", value);
    const total = each * 5 + 10;
    expect(await caps(notes, { storagePerUser: 100_000, storageTotal: total })).toBe(204);
    const writes = await Promise.all(Array.from({ length: 16 }, async (_, index) => {
      const agent = index % 2 === 0 ? alice : bob;
      return (await put(agent, `k${String(index).padStart(2, "0")}`, value)).status;
    }));
    expect(writes.filter((status) => status === 204)).toHaveLength(5);
    expect(writes.filter((status) => status === 409)).toHaveLength(11);
    expect((await usage()).used).toBe(each * 5);
    // The same for one user's cap, all from one user.
    expect((await admin.delete(`/api/admin/widgets/${notes}/storage`).send({})).status).toBe(200);
    expect(await caps(notes, { storagePerUser: each * 3, storageTotal: null })).toBe(204);
    const mine = await Promise.all(Array.from({ length: 10 }, async (_, index) => (await put(alice, `k${String(index).padStart(2, "0")}`, value)).status));
    expect(mine.filter((status) => status === 204)).toHaveLength(3);
    expect((await usage()).used).toBe(each * 3);
  });

  it("lets admins see usage by person and clear one person's data or everyone's, audited", async () => {
    expect((await admin.delete(`/api/admin/widgets/${notes}/storage`).send({})).status).toBe(200);
    expect(await caps(notes, { storagePerUser: 4000, storageTotal: null })).toBe(204);
    expect((await put(alice, "a", "aaa")).status).toBe(204);
    expect((await put(bob, "b", "bbbbbb")).status).toBe(204);
    const seen = (await admin.get(`/api/admin/widgets/${notes}/storage`)).body as { users: { name: string; used: number }[]; perUser: number; total: number | null };
    expect(seen).toMatchObject({ perUser: 4000, total: null });
    expect(seen.users.map((user) => user.name).sort()).toEqual(["alice", "bob"]);
    expect((await admin.delete(`/api/admin/widgets/${notes}/storage?user=${bobId}`).send({})).body).toEqual({ removed: 1 });
    expect(await get(bob, "b")).toEqual({ found: false });
    expect(await get(alice, "a")).toEqual({ found: true, value: "aaa" });
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; details: Record<string, unknown> }[];
    expect(audit.filter((entry) => entry.action === "widget.storageClear").map((entry) => entry.details)).toContainEqual({ user: bobId, removed: 1 });
    expect((await alice.get(`/api/admin/widgets/${notes}/storage`)).status).toBe(403);
  });

  it("gives a widget made before its package had storage the new version's recommended limit when it's approved", async () => {
    const older = { ...manifest("plain", false), version: "1.0.0" };
    const newer = { ...manifest("plain", true), version: "1.1.0" };
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(older) })).status).toBe(201);
    expect((await widgetOf(plain)).storagePerUser).toBeNull();
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(newer) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/plain").send({ enabled: true })).status).toBe(204);
    expect(await widgetOf(plain)).toMatchObject({ storagePerUser: 2048, storageTotal: null });
    expect((await admin.get(`/api/admin/widgets/${plain}/storage`)).status).toBe(200);
    expect((await put(alice, "after", "upgrade", plain)).status).toBe(204);
  });

  it("deletes a user's data with the user, and everyone's with the widget", async () => {
    expect((await put(bob, "b", "bbb")).status).toBe(204);
    expect((await admin.delete(`/api/admin/users/${bobId}`).send({})).status).toBe(204);
    expect((await usage()).users.map((user) => user.userId)).not.toContain(bobId);
    expect((await admin.delete(`/api/admin/widgets/${notes}`).send({})).status).toBe(204);
    expect((await admin.get(`/api/admin/widgets/${notes}/storage`)).status).toBe(404);
  });
});
