/**
 * Purpose: Integration tests for "See as" (previewing a group's, a user's or a visitor's view), on every database.
 * Responsibilities: The menu is built for the previewed audience; /api/me names the preview; nothing can be changed
 *                   while previewing (stopping and signing out aside); delegation limits who can be previewed; it
 *                   needs the matching manage permission; start and stop are audited.
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const HELPER = { username: "helper", password: "velvet kettle orbit" };

describe(`seeing the dashboard as someone else on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let helper: supertest.Agent;
  const ids: Record<string, string> = {};

  const labels = async (agent: supertest.Agent): Promise<string[]> =>
    ((await agent.get("/api/menu")).body as { entries: { label: string }[] }).entries.map((entry) => entry.label).sort();
  const id = (key: string): string => ids[key] ?? "";

  beforeAll(async () => {
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    ids["admins"] = groups.find((group) => group.key === "administrators")?.id ?? "";
    ids["guest"] = groups.find((group) => group.key === "guest")?.id ?? "";
    for (const key of ["family", "helpers"]) {
      ids[key] = ((await admin.post("/api/admin/groups").send({ key, name: key === "family" ? "Family" : "Helpers" })).body as { id: string }).id;
    }
    expect((await admin.put(`/api/admin/groups/${id("helpers")}/permissions/groups.manage`).send({})).status).toBe(204);
    for (const [key, user, group] of [["ann", ANN, "family"], ["helper", HELPER, "helpers"]] as const) {
      ids[key] = ((await admin.post("/api/admin/users").send(user)).body as { id: string }).id;
      expect((await admin.put(`/api/admin/groups/${id(group)}/members/${id(key)}`).send({})).status).toBe(204);
    }
    helper = instance.agent();
    expect((await helper.post("/api/auth/login").send(HELPER)).status).toBe(200);
    const item = async (label: string, rules: Record<string, unknown>): Promise<void> => {
      expect((await admin.post("/api/admin/menu/entries").send({ kind: "item", label, url: `https://${label.toLowerCase()}.example`, ...rules })).status).toBe(201);
    };
    await item("Admin", { allowGroups: [id("admins")] });
    await item("Family", { allowGroups: [id("family")] });
    await item("Ann", { allowUsers: [id("ann")] });
    await item("Lobby", { allowGroups: [id("guest")] });
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("builds the menu for a previewed group, and names it in /api/me", async () => {
    expect(await labels(admin)).toEqual(["Admin"]);
    expect((await admin.post("/api/preview").send({ kind: "group", id: id("family") })).status).toBe(204);
    expect(await labels(admin)).toEqual(["Family"]);
    expect((await admin.get("/api/me")).body).toMatchObject({ principal: { username: "admin" }, preview: { kind: "group", id: id("family"), name: "Family" } });
    // The interface offers what a member would get, not the admin's own access (which the server still enforces).
    expect((await admin.get("/api/me")).body).toMatchObject({ permissions: [], menuStatus: false });
  });

  it("refuses every change while previewing, except stopping", async () => {
    const refused = await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Nope", url: "https://nope.example", allowGroups: [] });
    expect(refused.status).toBe(403);
    expect((refused.body as { error: { message: string } }).error.message).toContain("Stop previewing");
    expect((await admin.delete("/api/preview").send({})).status).toBe(204);
    expect(await labels(admin)).toEqual(["Admin"]);
    expect((await admin.get("/api/me")).body).toMatchObject({ preview: null, permissions: ["system.admin"] });
  });

  it("previews one user (their groups and own rules) and a signed-out visitor", async () => {
    expect((await admin.post("/api/preview").send({ kind: "user", id: id("ann") })).status).toBe(204);
    expect(await labels(admin)).toEqual(["Ann", "Family"]);
    expect((await admin.post("/api/preview").send({ kind: "guest" })).status).toBe(403); // still previewing: stop first
    expect((await admin.delete("/api/preview").send({})).status).toBe(204);
    expect((await admin.post("/api/preview").send({ kind: "guest" })).status).toBe(204);
    expect(await labels(admin)).toEqual(["Lobby"]);
    expect((await admin.delete("/api/preview").send({})).status).toBe(204);
  });

  it("only previews views whose permissions the admin holds, with the matching permission", async () => {
    expect((await helper.post("/api/preview").send({ kind: "group", id: id("family") })).status).toBe(204);
    expect((await helper.delete("/api/preview").send({})).status).toBe(204);
    const admins = await helper.post("/api/preview").send({ kind: "group", id: id("admins") });
    expect(admins.status).toBe(403);
    expect((admins.body as { error: { message: string } }).error.message).toContain("system.admin");
    expect((await helper.post("/api/preview").send({ kind: "user", id: id("ann") })).status).toBe(403); // no users.manage
    expect((await instance.agent().post("/api/preview").send({ kind: "guest" })).status).toBe(401);
    expect((await admin.post("/api/preview").send({ kind: "group", id: "99999999-9999-4999-8999-999999999999" })).status).toBe(404);
  });

  it("audits starting and stopping", async () => {
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; target: string | null }[];
    expect(audit.filter((event) => event.action === "preview.start").length).toBeGreaterThanOrEqual(4);
    expect(audit.filter((event) => event.action === "preview.stop").length).toBeGreaterThanOrEqual(4);
    expect(audit.some((event) => event.action === "preview.start" && event.target === id("ann"))).toBe(true);
  });
});
