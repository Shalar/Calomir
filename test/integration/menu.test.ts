/**
 * Purpose: Integration tests for the menu over HTTP, on every database in the matrix.
 * Responsibilities: Admin-only editing, structure rules (folders top level, one level of nesting), visibility
 *                   (allow, deny after allow, Guest only for signed-out visitors, inheritance, disabled, empty
 *                   folders), ordering and moves, stale-version rejection with the current tree, parallel
 *                   moves, deleting folders, framing status, and live pushes over the event stream.
 * Dependencies: ../support/test-instance, ../support/test-databases, ../support/event-stream
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FrameStatus } from "../../src/db/entities/menu-item.entity.js";
import { EventStreamClient, sessionCookieOf } from "../support/event-stream.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const MEMBER = { username: "member", password: "another horse battery" };

interface AdminEntry { id: string; kind: string; version: number; label: string; children: AdminEntry[]; frameStatus: string | null }
interface UserEntry { kind: string; id: string; label: string; items?: UserEntry[]; frameStatus?: string | null }

describe(`menu on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let member: supertest.Agent;
  let memberCookie: string;
  let memberId: string;
  const groupIds = new Map<string, string>();
  let probeAnswer: FrameStatus = "unknown";

  const group = (key: string): string => groupIds.get(key) ?? "";
  const createGroup = async (key: string): Promise<string> => {
    const created = await admin.post("/api/admin/groups").send({ key, name: key });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { id: string }).id;
    groupIds.set(key, id);
    return id;
  };
  const create = async (body: Record<string, unknown>): Promise<string> => {
    const created = await admin.post("/api/admin/menu/entries").send(body);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return (created.body as { id: string }).id;
  };
  const tree = async (): Promise<AdminEntry[]> => ((await admin.get("/api/admin/menu")).body as { entries: AdminEntry[] }).entries;
  const find = (entries: AdminEntry[], id: string): AdminEntry | undefined => entries.flatMap((entry) => [entry, ...entry.children]).find((entry) => entry.id === id);
  const versionOf = async (id: string): Promise<number> => find(await tree(), id)?.version ?? 0;
  const move = async (id: string, parentId: string | null, afterId: string | null, version?: number): Promise<supertest.Response> =>
    admin.post(`/api/admin/menu/entries/${id}/move`).send({ version: version ?? (await versionOf(id)), parentId, afterId });
  const labels = (entries: readonly UserEntry[]): string[] => entries.flatMap((entry) => (entry.kind === "folder" ? [`${entry.label}/`, ...(entry.items ?? []).map((item) => `${entry.label}/${item.label}`)] : [entry.label]));
  const menuOf = async (agent: supertest.Agent): Promise<string[]> => labels(((await agent.get("/api/menu")).body as { entries: UserEntry[] }).entries);
  const topLevel = async (): Promise<string[]> => (await tree()).map((entry) => entry.label);
  const addMember = async (key: string): Promise<void> => {
    expect((await admin.put(`/api/admin/groups/${group(key)}/members/${memberId}`).send({})).status).toBe(204);
  };

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start({ frameProbe: { check: async () => Promise.resolve(probeAnswer) } });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const created = await admin.post("/api/admin/users").send(MEMBER);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    memberId = (created.body as { id: string }).id;
    member = instance.agent();
    const login = await member.post("/api/auth/login").send(MEMBER);
    expect(login.status).toBe(200);
    memberCookie = sessionCookieOf(login.headers["set-cookie"]);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    groupIds.set("guest", groups.find((entry) => entry.key === "guest")?.id ?? "");
    groupIds.set("administrators", groups.find((entry) => entry.key === "administrators")?.id ?? "");
    await createGroup("staff");
    await createGroup("ops");
    await createGroup("kids");
    expect((await admin.put(`/api/admin/groups/${group("ops")}/parents/${group("staff")}`).send({})).status).toBe(204);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("lets only menu.manage edit the menu", async () => {
    expect((await member.get("/api/admin/menu")).status).toBe(403);
    expect((await instance.agent().get("/api/admin/menu")).status).toBe(401);
    expect((await member.post("/api/admin/menu/entries").send({ kind: "folder", label: "x" })).status).toBe(403);
  });

  it("rejects bad URLs and nesting beyond one folder", async () => {
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "x", url: "javascript:alert(1)" })).status).toBe(400);
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "folder", label: "x", parentId: group("staff") })).status).toBe(400);
    const folder = await create({ kind: "folder", label: "Outer" });
    const other = await create({ kind: "folder", label: "Other" });
    const item = await create({ kind: "item", label: "Inside", url: "https://inside.example", parentId: folder });
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Deeper", url: "https://deeper.example", parentId: item })).status).toBe(400);
    expect((await move(other, folder, null)).status).toBe(400);
    expect((await move(item, item, null)).status).toBe(400);
    for (const id of [item, folder, other]) {
      expect((await admin.delete(`/api/admin/menu/entries/${id}`).send({})).status).toBe(204);
    }
  });

  it("filters by allowed groups, then deny groups, with inheritance and Guest only for signed-out visitors", async () => {
    await create({ kind: "item", label: "Public", url: "https://public.example", allowGroups: [group("guest")] });
    await create({ kind: "item", label: "Everyone", url: "https://everyone.example", allowGroups: [group("guest"), group("staff")] });
    await create({ kind: "item", label: "Staff", url: "https://staff.example", allowGroups: [group("staff")] });
    await create({ kind: "item", label: "Grown-ups", url: "https://grown.example", allowGroups: [group("staff")], denyGroups: [group("kids")] });
    await create({ kind: "item", label: "Off", url: "https://off.example", allowGroups: [group("staff")], enabled: false });
    await create({ kind: "item", label: "Nobody", url: "https://nobody.example" });
    await create({ kind: "folder", label: "Empty" });

    expect(await menuOf(instance.agent())).toEqual(["Public", "Everyone"]);
    expect(await menuOf(member)).toEqual([]);
    await addMember("ops");
    expect(await menuOf(member)).toEqual(["Everyone", "Staff", "Grown-ups"]);
    await addMember("kids");
    expect(await menuOf(member)).toEqual(["Everyone", "Staff"]);
    expect(await menuOf(admin)).toEqual([]);
  });

  it("orders entries and moves them, into and out of folders", async () => {
    const top = await tree();
    const idOf = (label: string): string => top.find((entry) => entry.label === label)?.id ?? "";
    expect((await move(idOf("Staff"), null, null)).status).toBe(204);
    expect((await topLevel()).slice(0, 3)).toEqual(["Staff", "Public", "Everyone"]);
    expect((await move(idOf("Staff"), null, idOf("Everyone"))).status).toBe(204);
    expect((await topLevel()).slice(0, 3)).toEqual(["Public", "Everyone", "Staff"]);
    const folder = await create({ kind: "folder", label: "Tools" });
    expect((await move(idOf("Staff"), folder, null)).status).toBe(204);
    expect((await move(idOf("Grown-ups"), folder, idOf("Staff"))).status).toBe(204);
    expect(await menuOf(member)).toEqual(["Everyone", "Tools/", "Tools/Staff"]);
    expect((await admin.delete(`/api/admin/groups/${group("kids")}/members/${memberId}`).send({})).status).toBe(204);
    expect(await menuOf(member)).toEqual(["Everyone", "Tools/", "Tools/Staff", "Tools/Grown-ups"]);
  });

  it("rejects a move with a stale version and returns the current tree", async () => {
    const id = (await tree()).find((entry) => entry.label === "Public")?.id ?? "";
    const stale = await versionOf(id);
    expect((await move(id, null, null, stale)).status).toBe(204);
    const rejected = await move(id, null, null, stale);
    expect(rejected.status).toBe(409);
    const body = rejected.body as { error: { code: string }; current: { entries: AdminEntry[] } };
    expect(body.error.code).toBe("stale");
    expect(find(body.current.entries, id)?.version).toBe(stale + 1);
    const edited = await admin.put(`/api/admin/menu/entries/${id}`).send({ version: stale, label: "Renamed" });
    expect(edited.status).toBe(409);
  });

  it("keeps every entry in a distinct place when moves run in parallel", async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, async (_, index) => create({ kind: "item", label: `P${String(index)}`, url: "https://p.example", allowGroups: [group("administrators")] })));
    const versions = await Promise.all(ids.map(async (id) => versionOf(id)));
    const results = await Promise.all(ids.map(async (id, index) => move(id, null, null, versions[index])));
    expect(results.map((result) => result.status)).toEqual(ids.map(() => 204));
    const order = (await topLevel()).filter((label) => /^P\d$/.test(label));
    expect([...order].sort()).toEqual(["P0", "P1", "P2", "P3", "P4", "P5"]);
    expect((await menuOf(admin)).filter((label) => /^P\d$/.test(label))).toEqual(order);
  });

  it("moves a deleted folder's items to the top level", async () => {
    const folder = (await tree()).find((entry) => entry.label === "Tools");
    expect(folder?.children.map((child) => child.label)).toEqual(["Staff", "Grown-ups"]);
    expect((await admin.delete(`/api/admin/menu/entries/${folder?.id ?? ""}`).send({})).status).toBe(204);
    expect((await topLevel()).slice(-2)).toEqual(["Staff", "Grown-ups"]);
  });

  it("records whether an item's site allows framing", async () => {
    const id = (await tree()).find((entry) => entry.label === "Everyone")?.id ?? "";
    probeAnswer = "blocked";
    const checked = await admin.post(`/api/admin/menu/entries/${id}/frame-check`).send({});
    expect(checked.body).toEqual({ frameStatus: "blocked" });
    const seen = ((await member.get("/api/menu")).body as { entries: UserEntry[] }).entries.find((entry) => entry.id === id);
    expect(seen?.frameStatus).toBe("blocked");
    probeAnswer = "unknown";
  });

  it("pushes menu changes and permission changes to open streams, per user", async () => {
    const memberStream = await EventStreamClient.open(instance.server.host.requestListener, "/api/menu/events", memberCookie);
    const guestStream = await EventStreamClient.open(instance.server.host.requestListener, "/api/menu/events", undefined);
    try {
      expect(memberStream.status).toBe(200);
      expect(memberStream.header("content-type")).toContain("text/event-stream");
      expect(memberStream.header("x-accel-buffering")).toBe("no");
      const parse = (data: string): string[] => labels((JSON.parse(data) as { entries: UserEntry[] }).entries);
      expect(parse((await memberStream.next("menu")).data)).toContain("Staff");
      expect(parse((await guestStream.next("menu")).data)).toEqual(["Public", "Everyone"]);

      const live = await create({ kind: "item", label: "Live", url: "https://live.example", allowGroups: [group("ops")] });
      expect(parse((await memberStream.next("menu", (data) => data.includes("Live"))).data)).toContain("Live");

      expect((await move(live, null, null)).status).toBe(204);
      expect(parse((await memberStream.next("menu", (data) => parse(data)[0] === "Live")).data)[0]).toBe("Live");

      expect((await admin.delete(`/api/admin/groups/${group("ops")}/members/${memberId}`).send({})).status).toBe(204);
      expect(parse((await memberStream.next("menu", (data) => !data.includes("Live"))).data)).toEqual([]);

      expect((await member.post("/api/auth/logout").send({})).status).toBe(204);
      expect(JSON.parse((await memberStream.next("principal")).data)).toEqual({ kind: "guest" });
      expect(parse((await memberStream.next("menu")).data)).toEqual(["Public", "Everyone"]);
    } finally {
      await memberStream.close();
      await guestStream.close();
    }
  });
});
