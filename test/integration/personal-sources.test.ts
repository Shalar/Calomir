/**
 * Purpose: Integration tests for people's own sources in widgets, on every database.
 * Responsibilities: Only people ticked "Can add own sources" may add them, of the kinds the manifest allows and up to
 *                   the widget's maximum; a source reaches only its owner (start data, calls, cache), with its owner's
 *                   credential and no data filters; addresses must be public unless the admin allows them, checked when
 *                   saving and again when connecting; admins see sources under stable pseudonyms (never owners' names,
 *                   paths or credentials) and can stop one, which its owner sees; sources go with their user.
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
const ALICE = { username: "alice", password: "velvet kettle orbit" };
const BOB = { username: "bob", password: "staple kettle orbit" };
const SHARED = "f1111111-1111-4111-8111-111111111111";

function manifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "feeds", version: "1.0.0", title: "Feeds", description: "Test widget with own sources.", ui: { entry: "index.html" },
    services: {
      shared: { label: "Shared", url: "base", secret: { type: "key", header: "X-Key" } },
      mine: { label: "My feed", url: "base", secret: { type: "key", label: "Feed key", header: "X-Key" } },
    },
    settings: [{ type: "services", key: "services", label: "Feeds", kinds: ["shared", "mine"], min: 1, max: 4, perUser: { kinds: ["mine"], max: 3 } }],
    actions: [
      { name: "items", service: "shared", method: "GET", path: "/items", fields: ["name", "tags"], filters: [{ name: "tag", label: "Tags", value: "tags", options: { action: "tags", id: "id", label: "label" }, unset: false }] },
      { name: "tags", service: "shared", method: "GET", path: "/tags", fields: ["id", "label"] },
      { name: "myItems", service: "mine", method: "GET", path: "/items", fields: ["name", "tags"], cacheSeconds: 60 },
    ],
  };
}

describe(`own sources in widgets on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let feeds: Server;
  let origin = "";
  let admin: supertest.Agent;
  let alice: supertest.Agent;
  let bob: supertest.Agent;
  let team = "";
  let adders = "";
  let aliceId = "";
  let widget = "";
  let version = 0;
  const sources: string[] = [];

  beforeAll(async () => {
    feeds = createServer((request, response) => {
      const key = String(request.headers["x-key"] ?? "none");
      const body = request.url === "/tags" ? [{ id: 1, label: "one" }] : [{ name: `for ${key}`, tags: [1] }, { name: "untagged", tags: [] }];
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => feeds.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((feeds.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    team = ((await admin.post("/api/admin/groups").send({ key: "team", name: "Team" })).body as { id: string }).id;
    adders = ((await admin.post("/api/admin/groups").send({ key: "adders", name: "Adders" })).body as { id: string }).id;
    for (const [user, groups] of [[ALICE, [team, adders]], [BOB, [team]]] as const) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      for (const group of groups) {
        expect((await admin.put(`/api/admin/groups/${group}/members/${created.id}`).send({})).status).toBe(204);
      }
      if (user === ALICE) {
        aliceId = created.id;
      }
    }
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/feeds").send({ enabled: true })).status).toBe(204);
    const key = await testedSecret(admin, { name: "Shared key", service: "shared", credential: { type: "key", value: "shared-key" }, allowedOrigins: [origin] });
    const withGuest = await admin.post("/api/admin/widgets").send({ type: "feeds", title: "Feeds", settings: { services: [{ id: SHARED, name: "Shared", kind: "shared", url: origin, secretId: key }] },
      allowGroups: [team], sourceGroups: [((await admin.get("/api/admin/groups")).body as { id: string; key: string | null }[]).find((group) => group.key === "guest")?.id ?? ""] });
    expect(withGuest.status).toBe(400);
    expect((await admin.post("/api/admin/widgets").send({ type: "feeds", title: "Feeds", settings: { services: [{ id: SHARED, name: "Shared", kind: "shared", url: origin, secretId: key }] }, allowGroups: [team], personalMax: 9 })).status).toBe(400);
    const created = await admin.post("/api/admin/widgets").send({
      type: "feeds", title: "Feeds", settings: { services: [{ id: SHARED, name: "Shared", kind: "shared", url: origin, secretId: key }] },
      allowGroups: [team], sourceGroups: [adders], personalMax: 2, personalOrigins: [origin],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
    version = ((await admin.get("/api/admin/widgets")).body as { id: string; version: number }[]).find((entry) => entry.id === widget)?.version ?? 0;
    alice = instance.agent();
    bob = instance.agent();
    expect((await alice.post("/api/auth/login").send(ALICE)).status).toBe(200);
    expect((await bob.post("/api/auth/login").send(BOB)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { feeds.close(() => { resolve(); }); });
  });

  const add = (agent: supertest.Agent, body: Record<string, unknown>): supertest.Test => agent.post(`/api/widgets/${widget}/sources`).send(body);

  it("lets only ticked people add sources, of the allowed kinds, up to the widget's maximum", async () => {
    const mine = (await alice.get(`/api/widgets/${widget}/sources`)).body as { canAdd: boolean; max: number; kinds: { kind: string; label: string }[] };
    expect(mine).toMatchObject({ canAdd: true, max: 2, kinds: [{ kind: "mine", label: "My feed" }] });
    expect(((await bob.get(`/api/widgets/${widget}/sources`)).body as { canAdd: boolean }).canAdd).toBe(false);
    const board = async (agent: supertest.Agent): Promise<boolean | undefined> => ((await agent.get("/api/widgets")).body as { id: string; ownSources: boolean }[]).find((entry) => entry.id === widget)?.ownSources;
    expect(await board(alice)).toBe(true);
    expect(await board(bob)).toBe(false);
    expect((await add(bob, { name: "Bob's", kind: "mine", url: origin, credential: { type: "key", value: "bob-key" } })).status).toBe(403);
    expect((await add(alice, { name: "Wrong kind", kind: "shared", url: origin, credential: { type: "key", value: "k" } })).status).toBe(400);
    expect((await add(alice, { name: "No key", kind: "mine", url: origin })).status).toBe(400);
    for (const name of ["My secret feed", "Second"]) {
      const created = await add(alice, { name, kind: "mine", url: `${origin}/`, credential: { type: "key", value: "alice-key" } });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      sources.push((created.body as { id: string }).id);
    }
    expect((await add(alice, { name: "Third", kind: "mine", url: origin, credential: { type: "key", value: "alice-key" } })).status).toBe(409);
    expect((await instance.agent().post(`/api/widgets/${widget}/sources`).send({ name: "x", kind: "mine", url: origin, credential: { type: "key", value: "k" } })).status).toBe(404);
  });

  it("gives a source only to its owner, with their credential and without data filters", async () => {
    const start = (await alice.get(`/api/widgets/${widget}/start`)).body as { services: { id: string; personal?: boolean }[] };
    expect(start.services).toContainEqual({ id: sources[0], name: "My secret feed", kind: "mine", personal: true });
    const bobStart = (await bob.get(`/api/widgets/${widget}/start`)).body as { services: { id: string }[] };
    expect(bobStart.services.map((service) => service.id)).toEqual([SHARED]);
    const mine = await alice.post(`/api/widgets/${widget}/actions/myItems`).send({ service: sources[0] });
    expect(mine.body).toEqual({ data: [{ name: "for alice-key", tags: [1] }, { name: "untagged", tags: [] }] });
    expect((await bob.post(`/api/widgets/${widget}/actions/myItems`).send({ service: sources[0] })).status).toBe(403);
    // The shared service keeps its filter: nobody was granted any tag, so nothing shows.
    expect((await alice.post(`/api/widgets/${widget}/actions/items`).send({ service: SHARED })).body).toEqual({ data: [] });
  });

  it("refuses internal addresses the admin didn't allow, when saving and when connecting", async () => {
    expect((await add(alice, { name: "Local", kind: "mine", url: "http://localhost:9/", credential: { type: "key", value: "k" } })).status).toBe(400);
    expect((await add(alice, { name: "Private", kind: "mine", url: "http://192.168.1.10/", credential: { type: "key", value: "k" } })).status).toBe(400);
    expect((await admin.put(`/api/admin/widgets/${widget}`).send({ version, personalOrigins: [] })).status).toBe(204);
    version += 1;
    const refused = await alice.post(`/api/widgets/${widget}/actions/myItems`).send({ service: sources[1] });
    expect(refused.status).toBe(502);
    expect(JSON.stringify(refused.body)).toContain("isn't on a public address");
    expect((await admin.put(`/api/admin/widgets/${widget}`).send({ version, personalOrigins: [origin] })).status).toBe(204);
    version += 1;
  });

  it("refuses loopback and metadata addresses written inside IPv6, when saving and when connecting", async () => {
    // The URL parser turns [::ffff:127.0.0.1] into [::ffff:7f00:1]; both must count as 127.0.0.1.
    const port = new URL(origin).port;
    const mapped = `http://[::ffff:7f00:1]:${port}`;
    // Room for one more source, so only the address check stands between Alice and the server on 127.0.0.1.
    expect((await admin.put(`/api/admin/widgets/${widget}`).send({ version, personalMax: 3 })).status).toBe(204);
    version += 1;
    for (const host of ["[::ffff:127.0.0.1]", "[::ffff:7f00:1]", "[::127.0.0.1]", "[64:ff9b::7f00:1]", "[2002:7f00:1::]", "[::ffff:169.254.169.254]", "198.18.0.1"]) {
      const saved = await add(alice, { name: "Sneaky", kind: "mine", url: `http://${host}:${port}/`, credential: { type: "key", value: "k" } });
      expect(saved.status, `${host}: ${JSON.stringify(saved.body)}`).toBe(400);
    }
    // A source saved while the admin allowed the address can't be reached once they take it back.
    expect((await admin.put(`/api/admin/widgets/${widget}`).send({ version, personalOrigins: [origin, mapped] })).status).toBe(204);
    version += 1;
    const sneaky = await add(alice, { name: "Mapped", kind: "mine", url: `${mapped}/`, credential: { type: "key", value: "k" } });
    expect(sneaky.status, JSON.stringify(sneaky.body)).toBe(201);
    const sneakyId = (sneaky.body as { id: string }).id;
    expect((await admin.put(`/api/admin/widgets/${widget}`).send({ version, personalOrigins: [origin], personalMax: 2 })).status).toBe(204);
    version += 1;
    const refused = await alice.post(`/api/widgets/${widget}/actions/myItems`).send({ service: sneakyId });
    expect(refused.status).toBe(502);
    expect(JSON.stringify(refused.body)).toContain("isn't on a public address");
    expect((await alice.delete(`/api/widgets/${widget}/sources/${sneakyId}`).send({})).status).toBe(204);
  });

  it("shows admins pseudonyms, never names, paths or credentials, and lets them stop a source", async () => {
    const own = (await alice.get(`/api/widgets/${widget}/sources`)).body as { sources: { id: string; name: string; pseudonym: string }[] };
    const listed = (await admin.get("/api/admin/secrets/personal")).body as { id: string; pseudonym: string; userName: string; origin: string }[];
    expect(listed).toHaveLength(2);
    for (const source of own.sources) {
      expect(source.pseudonym).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+( \d+)?$/);
      expect(listed.find((entry) => entry.id === source.id)?.pseudonym).toBe(source.pseudonym);
    }
    const text = JSON.stringify(listed);
    expect(text).not.toContain("My secret feed");
    expect(text).not.toContain("alice-key");
    expect(listed[0]).toMatchObject({ userName: "alice", origin });
    expect((await admin.get(`/api/admin/users/${aliceId}/widget-sources`)).body).toEqual(listed);
    expect((await alice.get("/api/admin/secrets/personal")).status).toBe(403);

    const first = own.sources[0];
    expect((await admin.delete(`/api/admin/users/${aliceId}/widget-sources/${first?.id ?? ""}`).send({})).status).toBe(204);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; details: Record<string, unknown> }[];
    const entry = audit.find((candidate) => candidate.action === "personalSource.remove");
    expect(entry?.details).toMatchObject({ pseudonym: first?.pseudonym, user: aliceId, origin });
    expect(JSON.stringify(audit)).not.toContain("My secret feed");
    const after = (await alice.get(`/api/widgets/${widget}/sources`)).body as { sources: { id: string; removed: boolean }[] };
    expect(after.sources.find((source) => source.id === first?.id)?.removed).toBe(true);
    expect((await alice.post(`/api/widgets/${widget}/actions/myItems`).send({ service: first?.id })).status).toBe(403);
    expect((await alice.delete(`/api/widgets/${widget}/sources/${first?.id ?? ""}`).send({})).status).toBe(204);
    expect(((await alice.get(`/api/widgets/${widget}/sources`)).body as { sources: unknown[] }).sources).toHaveLength(1);
  });

  it("deletes a person's sources with them", async () => {
    expect((await admin.delete(`/api/admin/users/${aliceId}`).send({})).status).toBe(204);
    expect((await admin.get("/api/admin/secrets/personal")).body).toEqual([]);
  });
});
