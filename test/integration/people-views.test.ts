/**
 * Purpose: Integration tests for people views (#32) on every database, against a Tautulli-like fake: Anonymous by
 *          default, Self and anonymous with and without a linked account, Everything, the most open view of a
 *          viewer's groups, a cached answer seen by two people, an account moved to another person, the accounts
 *          list kept from viewers, and that no other person's name or picture reaches the widget.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { packageBase64, statsManifest } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const BOB = { username: "bob", password: "lantern meadow quartz" };
const ENTRY = "e1111111-1111-4111-8111-111111111111";

const ROWS = [
  { user_id: 11, friendly_name: "Ann Real", user_thumb: "https://plex.tv/ann.png", total_plays: 9 },
  { user_id: 22, friendly_name: "Bob Real", user_thumb: "https://plex.tv/bob.png", total_plays: 4 },
  { user_id: 33, friendly_name: "Cy Real", user_thumb: "https://plex.tv/cy.png", total_plays: 1 },
];

describe(`people views on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let tautulli: Server;
  let calls = 0;
  let admin: supertest.Agent;
  let ann: supertest.Agent;
  let bob: supertest.Agent;
  const ids: Record<string, string> = {};
  let widget = "";
  const mail: { to: string; text: string }[] = [];

  beforeAll(async () => {
    tautulli = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://x");
      const body = url.searchParams.get("cmd") === "get_users"
        ? { response: { result: "success", data: [...ROWS.map((row) => ({ user_id: row.user_id, friendly_name: row.friendly_name, email: `${row.friendly_name.split(" ")[0]?.toLowerCase() ?? ""}@example.com` })), { user_id: 44, friendly_name: "Twin", email: "cy@example.com" }] } }
        : url.searchParams.get("cmd") === "get_home_stats"
          ? { response: { result: "success", data: [{ stat_id: "top_users", rows: ROWS }, { stat_id: "last_watched", rows: [ROWS[2]] }] } }
          : { response: { result: "success", data: {} } };
      if (url.searchParams.get("cmd") === "get_home_stats") {
        calls += 1;
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => tautulli.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${String((tautulli.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start({ mailTransport: { send: async (_config, message): Promise<void> => { mail.push(message); return Promise.resolve(); } } });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    for (const key of ["family", "friends"]) {
      ids[key] = ((await admin.post("/api/admin/groups").send({ key, name: key })).body as { id: string }).id;
    }
    for (const user of [ANN, BOB]) {
      ids[user.username] = ((await admin.post("/api/admin/users").send(user)).body as { id: string }).id;
    }
    await admin.put(`/api/admin/groups/${ids["family"] ?? ""}/members/${ids["ann"] ?? ""}`).send({}).expect(204);
    await admin.put(`/api/admin/groups/${ids["friends"] ?? ""}/members/${ids["bob"] ?? ""}`).send({}).expect(204);
    await admin.post("/api/admin/widget-packages").send({ data: packageBase64(statsManifest()) }).expect(201);
    await admin.put("/api/admin/widget-packages/stats").send({ enabled: true }).expect(204);
    const secret = await testedSecret(admin, { name: "Tautulli key", service: "tautulli", credential: { type: "key", value: "key" }, allowedOrigins: [origin] });
    widget = ((await admin.post("/api/admin/widgets").send({ type: "stats", title: "Stats", allowGroups: [ids["family"], ids["friends"]], settings: { services: [{ id: ENTRY, name: "Tautulli", kind: "tautulli", url: origin, secretId: secret }] } })).body as { id: string }).id;
    ann = instance.agent();
    await ann.post("/api/auth/login").send(ANN).expect(200);
    bob = instance.agent();
    await bob.post("/api/auth/login").send(BOB).expect(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { tautulli.close(() => { resolve(); }); });
  });

  interface Row { user_id: unknown; friendly_name: unknown; user_thumb: unknown; total_plays: number }
  const stats = async (agent: supertest.Agent): Promise<{ raw: string; rows: Row[] }> => {
    const response = await agent.post(`/api/widgets/${widget}/actions/homeStats`).send({ service: ENTRY });
    expect(response.status).toBe(200);
    const body = response.body as { data: { response: { data: { rows: Row[] }[] } } };
    return { raw: JSON.stringify(body), rows: body.data.response.data.flatMap((group) => group.rows) };
  };
  const views = async (rules: { group?: string; user?: string; view: string }[]): Promise<void> => {
    await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({
      rules: rules.map((rule) => ({ ...(rule.group === undefined ? { userId: ids[rule.user ?? ""] } : { groupId: ids[rule.group] }), scope: `${ENTRY}:people~${rule.view}` })),
    }).expect(204);
  };
  const link = async (user: string, account: string): Promise<void> => {
    await admin.put(`/api/admin/widgets/${widget}/linked-accounts`).send({ userId: ids[user], serviceEntryId: ENTRY, externalId: account }).expect(204);
  };

  it("offers the three views and the service's accounts to link", async () => {
    const sections = (await admin.get(`/api/admin/widgets/${widget}/scopes`)).body as { key: string; kind?: string; options: { label: string }[]; accounts?: { id: string; label: string }[] }[];
    expect(sections).toEqual([expect.objectContaining({ key: `${ENTRY}:people`, kind: "people", options: [expect.objectContaining({ label: "anonymous" }), expect.objectContaining({ label: "self" }), expect.objectContaining({ label: "everyone" })] })]);
    expect(sections[0]?.accounts).toEqual([{ id: "11", label: "Ann Real" }, { id: "22", label: "Bob Real" }, { id: "33", label: "Cy Real" }, { id: "44", label: "Twin" }]);
  });

  it("keeps the accounts list from viewers", async () => {
    expect((await ann.post(`/api/widgets/${widget}/actions/users`).send({ service: ENTRY })).status).toBe(403);
  });

  it("is anonymous for a group with no choice, keeping the counts", async () => {
    const { raw, rows } = await stats(ann);
    expect(raw).not.toMatch(/Real|plex\.tv|"user_id":(11|22|33)\b/);
    expect(rows.map((row) => row.total_plays)).toEqual([9, 4, 1, 1]);
    expect(rows[2]?.friendly_name).toBe(rows[3]?.friendly_name);
  });

  it("shows a linked viewer their own rows with Self and anonymous, and only theirs; without a link, none", async () => {
    await views([{ group: "family", view: "self" }, { group: "friends", view: "self" }]);
    const before = calls;
    const unlinked = await stats(ann);
    expect(unlinked.raw).not.toMatch(/Real|plex\.tv/);
    await link("ann", "11");
    const linked = await stats(ann);
    expect(linked.rows[0]).toEqual(ROWS[0]);
    expect(linked.raw).not.toMatch(/Bob Real|Cy Real|bob\.png|cy\.png/);
    // The same cached answer, seen by Bob: Ann's row is anonymous for him.
    const forBob = await stats(bob);
    expect(forBob.raw).not.toMatch(/Real|plex\.tv/);
    expect(calls - before).toBeLessThanOrEqual(1);
  });

  it("moves an account linked to someone else, so one person's rows never show as two people's own", async () => {
    await link("bob", "11");
    expect((await stats(bob)).rows[0]).toEqual(ROWS[0]);
    expect((await stats(ann)).raw).not.toMatch(/Real/);
    const links = (await admin.get(`/api/admin/widgets/${widget}/linked-accounts`)).body as { userId: string; externalId: string }[];
    expect(links.map((one) => [one.userId, one.externalId])).toEqual([[ids["bob"], "11"]]);
  });

  it("gives Everything, and the most open view of a viewer's groups and own rules", async () => {
    await views([{ group: "family", view: "anonymous" }, { user: "ann", view: "everyone" }, { group: "friends", view: "anonymous" }]);
    expect((await stats(ann)).rows).toEqual([...ROWS, ROWS[2]]);
    expect((await stats(bob)).raw).not.toMatch(/Real/);
  });

  it("links people by a confirmed email only, filling gaps and never replacing a link", async () => {
    await admin.put("/api/admin/email").send({ enabled: true, host: "smtp.example.com", port: 587, security: "starttls", username: "m", password: "p", from: "c@example.com", publicUrl: "https://dash.example.com/" }).expect(200);
    const users = (await admin.get("/api/admin/users")).body as { id: string; username: string; version: number }[];
    const user = (name: string): { id: string; version: number } => users.find((candidate) => candidate.username === name) ?? { id: "", version: 0 };
    // Ann confirms hers; Bob's is set but unconfirmed; an email on two accounts (cy) is never guessed.
    for (const [name, email] of [["ann", "ann@example.com"], ["bob", "bob@example.com"]] as const) {
      const response = await admin.patch(`/api/admin/users/${user(name).id}`).send({ email, version: user(name).version });
      expect(response.status, JSON.stringify(response.body)).toBeLessThan(300);
    }
    await ann.post("/api/me/email/verify").send({}).expect(204);
    const token = /confirm-email\?token=([A-Za-z0-9_%-]+)/.exec([...mail].reverse().find((message) => message.to === "ann@example.com")?.text ?? "")?.[1] ?? "";
    await instance.agent().post("/api/auth/email/confirm").send({ token: decodeURIComponent(token) }).expect(204);
    // Bob's earlier link to 11 stays; take it away so Ann's email can match 11.
    const existing = (await admin.get(`/api/admin/widgets/${widget}/linked-accounts`)).body as { id: string }[];
    for (const link of existing) {
      await admin.delete(`/api/admin/widgets/${widget}/linked-accounts/${link.id}`).send({}).expect(204);
    }
    const result = (await admin.post(`/api/admin/widgets/${widget}/linked-accounts/by-email`).send({ serviceEntryId: ENTRY })).body as { linked: number; ambiguous: number };
    expect(result).toEqual({ linked: 1, ambiguous: 0 });
    const links = (await admin.get(`/api/admin/widgets/${widget}/linked-accounts`)).body as { userId: string; externalId: string }[];
    expect(links.map((link) => [link.userId, link.externalId])).toEqual([[ids["ann"], "11"]]);
    // Again: nothing new, nothing replaced.
    expect((await admin.post(`/api/admin/widgets/${widget}/linked-accounts/by-email`).send({ serviceEntryId: ENTRY })).body).toEqual({ linked: 0, ambiguous: 0 });
  });

  it("is anonymous again when the views are taken away", async () => {
    await views([]);
    expect((await stats(ann)).raw).not.toMatch(/Real|plex\.tv/);
    expect((await stats(bob)).raw).not.toMatch(/Real|plex\.tv/);
  });
});
