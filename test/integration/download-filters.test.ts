/**
 * Purpose: Integration tests for data filters on a download client, on every database: torrents in a map keyed by
 *          hash, filtered by category (choices from another action's map) and state (a fixed list), and a queue
 *          filtered by labels found in its own items; each group's rules judged on their own.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const KID = { username: "kid", password: "staple kettle orbit" };
const OPS = { username: "ops", password: "lantern meadow quartz" };
const ENTRY = "d1111111-1111-4111-8111-111111111111";

function manifest(): Record<string, unknown> {
  const category = { name: "category", label: "Categories", items: "torrents", value: "category", options: { action: "categories" }, unset: true };
  const state = { name: "state", label: "States", items: "torrents", value: "state", options: { fixed: [{ value: "downloading", label: "Downloading" }, { value: "seeding", label: "Seeding" }] } };
  return {
    sdk: 1, id: "downloads", version: "1.0.0", title: "Downloads", description: "Test download client widget.", ui: { entry: "index.html" },
    services: { torrent: { label: "Torrents", url: "base", secret: { type: "key", header: "X-Key" } } },
    settings: [{ type: "services", key: "services", label: "Clients", kinds: ["torrent"], min: 1, max: 1 }],
    actions: [
      { name: "torrents", service: "torrent", method: "GET", path: "/torrents", fields: ["torrents.*.name", "torrents.*.category", "torrents.*.state"], filters: [category, state] },
      { name: "categories", service: "torrent", method: "GET", path: "/categories", fields: ["*.savePath"], cacheSeconds: 60 },
      { name: "queue", service: "torrent", method: "GET", path: "/queue", fields: ["name", "labels"],
        filters: [{ name: "label", label: "Labels", value: "labels", options: { fromItems: true }, unset: true }] },
    ],
  };
}

const TORRENTS = {
  aa: { name: "Show", category: "tv", state: "seeding" },
  bb: { name: "Film", category: "movies", state: "downloading" },
  cc: { name: "Loose", category: "", state: "seeding" },
};

describe(`data filters on a download client on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let client: Server;
  let admin: supertest.Agent;
  let kid: supertest.Agent;
  let ops: supertest.Agent;
  let family = "";
  let opsGroup = "";
  let widget = "";

  beforeAll(async () => {
    client = createServer((request, response) => {
      const body = request.url === "/categories" ? { tv: { savePath: "/tv" }, movies: { savePath: "/movies" } }
        : request.url === "/queue" ? [{ name: "One", labels: ["kids", "hd"] }, { name: "Two", labels: ["hd"] }, { name: "Three", labels: [] }]
        : { torrents: TORRENTS, server: "x" };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => client.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${String((client.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    opsGroup = ((await admin.post("/api/admin/groups").send({ key: "ops", name: "Ops" })).body as { id: string }).id;
    const kidUser = (await admin.post("/api/admin/users").send(KID)).body as { id: string };
    const opsUser = (await admin.post("/api/admin/users").send(OPS)).body as { id: string };
    expect((await admin.put(`/api/admin/groups/${family}/members/${kidUser.id}`).send({})).status).toBe(204);
    expect((await admin.put(`/api/admin/groups/${family}/members/${opsUser.id}`).send({})).status).toBe(204);
    expect((await admin.put(`/api/admin/groups/${opsGroup}/members/${opsUser.id}`).send({})).status).toBe(204);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/downloads").send({ enabled: true })).status).toBe(204);
    const secret = await testedSecret(admin, { name: "Torrent key", service: "torrent", credential: { type: "key", value: "key" }, allowedOrigins: [origin] });
    widget = ((await admin.post("/api/admin/widgets").send({ type: "downloads", title: "Downloads", allowGroups: [family, opsGroup], settings: { services: [{ id: ENTRY, name: "Client", kind: "torrent", url: origin, secretId: secret }] } })).body as { id: string }).id;
    kid = instance.agent();
    expect((await kid.post("/api/auth/login").send(KID)).status).toBe(200);
    ops = instance.agent();
    expect((await ops.post("/api/auth/login").send(OPS)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { client.close(() => { resolve(); }); });
  });

  const torrents = async (agent: supertest.Agent): Promise<string[]> => {
    const body = (await agent.post(`/api/widgets/${widget}/actions/torrents`).send({ service: ENTRY })).body as { data: { torrents: Record<string, unknown> } };
    return Object.keys(body.data.torrents);
  };

  it("offers each filter's choices: a map's keys, a fixed list, and the values in the items", async () => {
    const sections = (await admin.get(`/api/admin/widgets/${widget}/scopes`)).body as { key: string; label: string; options: { label: string }[] }[];
    expect(sections.map((section) => [section.key, section.label, section.options.map((option) => option.label)])).toEqual([
      [`${ENTRY}:category`, "Categories", ["All", "None", "tv", "movies"]],
      [`${ENTRY}:state`, "States", ["All", "Downloading", "Seeding"]],
      [`${ENTRY}:label`, "Labels", ["All", "None", "kids", "hd"]],
    ]);
  });

  it("shows nothing until a group has a choice in every filter, then keeps the map's shape", async () => {
    expect(await torrents(kid)).toEqual([]);
    await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [{ groupId: family, scope: `${ENTRY}:category:tv` }, { groupId: family, scope: `${ENTRY}:category~none` }] }).expect(204);
    expect(await torrents(kid)).toEqual([]);
    await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [
      { groupId: family, scope: `${ENTRY}:category:tv` }, { groupId: family, scope: `${ENTRY}:category~none` }, { groupId: family, scope: `${ENTRY}:state~all` },
    ] }).expect(204);
    expect(await torrents(kid)).toEqual(["aa", "cc"]);
    const body = (await kid.post(`/api/widgets/${widget}/actions/torrents`).send({ service: ENTRY })).body as unknown;
    expect(body).toEqual({ data: { torrents: { aa: TORRENTS.aa, cc: TORRENTS.cc } } });
  });

  it("judges each group's rules on their own", async () => {
    await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [
      { groupId: family, scope: `${ENTRY}:category:tv` }, { groupId: family, scope: `${ENTRY}:state:seeding` },
      { groupId: opsGroup, scope: `${ENTRY}:category~all` }, { groupId: opsGroup, scope: `${ENTRY}:state:downloading` },
      { groupId: family, scope: `${ENTRY}:label:hd` },
    ] }).expect(204);
    expect(await torrents(kid)).toEqual(["aa"]);
    // In both groups: the family's seeding TV and Ops' downloads, but not (say) seeding films.
    expect(await torrents(ops)).toEqual(["aa", "bb"]);
    const queue = (await kid.post(`/api/widgets/${widget}/actions/queue`).send({ service: ENTRY })).body as { data: { name: string }[] };
    expect(queue.data.map((item) => item.name)).toEqual(["One", "Two"]);
  });

  it("drops rules for choices the service no longer offers", async () => {
    await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [
      { groupId: family, scope: `${ENTRY}:category:gone` }, { groupId: family, scope: `${ENTRY}:nofilter:x` }, { groupId: family, scope: `${ENTRY}:state~all` },
    ] }).expect(204);
    const listed = ((await admin.get("/api/admin/widgets")).body as { id: string; scopeRules: { scope: string }[] }[]).find((candidate) => candidate.id === widget);
    expect(listed?.scopeRules.map((rule) => rule.scope)).toEqual([`${ENTRY}:state~all`]);
  });
});
