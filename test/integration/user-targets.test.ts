/**
 * Purpose: Integration tests for rules that name individual users, not only groups, on every database.
 * Responsibilities: A menu item allowed for one user shows to them alone, and a denied user loses it despite their
 *                   group; a widget allowed for one user and a data filter for one user combine with group rules;
 *                   people are listed for the pickers with names only; deleting a user deletes their rules; unknown
 *                   users are refused.
 * Dependencies: vitest, ../support/fake-arr, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeArr } from "../support/fake-arr.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { calendarManifest, packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const BOB = { username: "bob", password: "velvet kettle orbit" };
const ENTRY = "44444444-4444-4444-8444-444444444444";
const QUERY = { start: "2030-01-01T00:00:00Z", end: "2030-02-01T00:00:00Z" };
const episode = (id: number, title: string, tags: number[]): Record<string, unknown> => ({
  id, title, airDateUtc: `2030-01-${String(10 + id).padStart(2, "0")}T20:00:00Z`, hasFile: false, monitored: true, series: { title: `${title} Show`, tags },
});

describe(`rules for individual users on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let sonarr: FakeArr;
  let admin: supertest.Agent;
  const agents: Record<string, supertest.Agent> = {};
  const ids: Record<string, string> = {};

  const as = (name: string): supertest.Agent => {
    const found = agents[name];
    if (found === undefined) {
      throw new Error(`no agent for ${name}`);
    }
    return found;
  };
  const labels = async (agent: supertest.Agent): Promise<string[]> =>
    ((await agent.get("/api/menu")).body as { entries: { label: string }[] }).entries.map((entry) => entry.label);

  beforeAll(async () => {
    sonarr = await FakeArr.start({ kind: "sonarr", apiKey: "sonarr-key-0005", tags: [{ id: 1, label: "kids" }, { id: 2, label: "anime" }], items: [episode(1, "Kids", [1]), episode(2, "Anime", [2])] });
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    ids["family"] = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    for (const [key, user] of [["ann", ANN], ["bob", BOB]] as const) {
      ids[key] = ((await admin.post("/api/admin/users").send(user)).body as { id: string }).id;
      expect((await admin.put(`/api/admin/groups/${ids["family"] ?? ""}/members/${ids[key] ?? ""}`).send({})).status).toBe(204);
      const agent = instance.agent();
      agents[key] = agent;
      expect((await agent.post("/api/auth/login").send(user)).status).toBe(200);
    }
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await sonarr.stop();
  });

  it("lists people for the pickers, names only", async () => {
    const people = (await admin.get("/api/admin/menu/people")).body as Record<string, unknown>[];
    expect(people.map((person) => person["username"])).toEqual(expect.arrayContaining(["admin", "ann", "bob"]));
    expect(Object.keys(people[0] ?? {}).sort()).toEqual(["disabled", "displayName", "id", "username"]);
    expect((await as("ann").get("/api/admin/menu/people")).status).toBe(403);
  });

  it("shows a menu item to one user, and hides one from a denied user despite their group", async () => {
    const family = ids["family"] ?? "";
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Ann's notes", url: "https://notes.example", allowUsers: [ids["ann"]] })).status).toBe(201);
    expect((await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Family wiki", url: "https://wiki.example", allowGroups: [family], denyUsers: [ids["bob"]] })).status).toBe(201);
    expect(await labels(as("ann"))).toEqual(["Ann's notes", "Family wiki"]);
    expect(await labels(as("bob"))).toEqual([]);
    const tree = (await admin.get("/api/admin/menu")).body as { entries: { label: string; allowUsers: string[]; denyUsers: string[] }[] };
    expect(tree.entries.find((entry) => entry.label === "Family wiki")).toMatchObject({ allowUsers: [], denyUsers: [ids["bob"]] });
    const refused = await admin.post("/api/admin/menu/entries").send({ kind: "item", label: "Ghost", url: "https://ghost.example", allowUsers: ["99999999-9999-4999-8999-999999999999"] });
    expect(refused.status).toBe(404);
  });

  it("gives one user a widget and their own data filter on top of their group's", async () => {
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
    const secret = { id: await testedSecret(admin, { name: "Sonarr key", service: "sonarr", credential: { type: "key", value: "sonarr-key-0005" }, allowedOrigins: [sonarr.url] }) };
    const created = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Shows", allowGroups: [], allowUsers: [ids["ann"], ids["bob"]],
      settings: { services: [{ id: ENTRY, name: "Sonarr", kind: "sonarr", url: sonarr.url, secretId: secret.id }] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const widget = (created.body as { id: string }).id;
    expect((await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [
      { groupId: ids["family"], scope: `${ENTRY}:tag:1` },
      { userId: ids["ann"], scope: `${ENTRY}:tag:2` },
    ] })).status).toBe(204);
    const titles = async (agent: supertest.Agent): Promise<string[]> =>
      ((await agent.post(`/api/widgets/${widget}/actions/episodes`).send({ service: ENTRY, query: QUERY })).body as { data: { title: string }[] }).data.map((item) => item.title).sort();
    expect(await titles(as("ann"))).toEqual(["Anime", "Kids"]);
    expect(await titles(as("bob"))).toEqual(["Kids"]);
    const listed = ((await admin.get("/api/admin/widgets")).body as { id: string; allowUsers: string[]; scopeRules: unknown[] }[]).find((item) => item.id === widget);
    expect(listed?.allowUsers.sort()).toEqual([ids["ann"], ids["bob"]].sort());
    expect(listed?.scopeRules).toEqual(expect.arrayContaining([{ userId: ids["ann"], scope: `${ENTRY}:tag:2` }]));
  });

  it("deletes a user's rules with the user", async () => {
    expect((await admin.delete(`/api/admin/users/${ids["ann"] ?? ""}`).send({})).status).toBe(204);
    const tree = (await admin.get("/api/admin/menu")).body as { entries: { label: string; allowUsers: string[] }[] };
    expect(tree.entries.find((entry) => entry.label === "Ann's notes")?.allowUsers).toEqual([]);
    const widgets = (await admin.get("/api/admin/widgets")).body as { allowUsers: string[]; scopeRules: { userId?: string }[] }[];
    expect(widgets[0]?.allowUsers).toEqual([ids["bob"]]);
    expect(widgets[0]?.scopeRules.some((rule) => rule.userId !== undefined)).toBe(false);
  });
});
