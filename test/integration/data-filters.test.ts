/**
 * Purpose: Integration tests for data filters on answers that aren't plain lists (#29), on every database: Plex's
 *          libraries (listed under MediaContainer.Directory) filter its sessions (MediaContainer.Metadata) by each
 *          session's single librarySectionID.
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
const PLEX = "c1111111-1111-4111-8111-111111111111";

function manifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "playing", version: "1.0.0", title: "Playing", description: "Test widget filtered by library.", ui: { entry: "index.html" },
    services: { plex: { label: "Plex", url: "base", secret: { type: "key", header: "X-Plex-Token" } } },
    settings: [{ type: "services", key: "services", label: "Plex", kinds: ["plex"], min: 1, max: 1 }],
    actions: [
      { name: "sessions", service: "plex", method: "GET", path: "/status/sessions", fields: ["MediaContainer.Metadata.title", "MediaContainer.Metadata.librarySectionID"],
        filters: [{ name: "tag", label: "Tags", items: "MediaContainer.Metadata", value: "librarySectionID", options: { action: "libraries", items: "MediaContainer.Directory", id: "key", label: "title" }, unset: false }] },
      { name: "libraries", service: "plex", method: "GET", path: "/library/sections", fields: ["MediaContainer.Directory.key", "MediaContainer.Directory.title"], cacheSeconds: 60 },
    ],
  };
}

describe(`data filters on lists inside answers on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let plex: Server;
  let admin: supertest.Agent;
  let kid: supertest.Agent;
  let family = "";
  let widget = "";

  beforeAll(async () => {
    plex = createServer((request, response) => {
      const body = request.url === "/library/sections"
        ? { MediaContainer: { size: 2, Directory: [{ key: "1", title: "Movies", agent: "x" }, { key: "2", title: "Kids" }] } }
        : { MediaContainer: { size: 2, Metadata: [{ title: "Grown-up film", librarySectionID: "1", User: { title: "dad" } }, { title: "Cartoon", librarySectionID: "2" }] } };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => plex.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${String((plex.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    const user = (await admin.post("/api/admin/users").send(KID)).body as { id: string };
    expect((await admin.put(`/api/admin/groups/${family}/members/${user.id}`).send({})).status).toBe(204);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/playing").send({ enabled: true })).status).toBe(204);
    const secret = await testedSecret(admin, { name: "Plex token", service: "plex", credential: { type: "key", value: "token" }, allowedOrigins: [origin] });
    widget = ((await admin.post("/api/admin/widgets").send({ type: "playing", title: "Playing", allowGroups: [family], settings: { services: [{ id: PLEX, name: "Plex", kind: "plex", url: origin, secretId: secret }] } })).body as { id: string }).id;
    kid = instance.agent();
    expect((await kid.post("/api/auth/login").send(KID)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { plex.close(() => { resolve(); }); });
  });

  it("offers the libraries as filter choices, from the list inside the answer", async () => {
    const sections = (await admin.get(`/api/admin/widgets/${widget}/scopes`)).body as { options: { scope: string; label: string }[] }[];
    expect(sections[0]?.options).toEqual([{ scope: `${PLEX}:tag~all`, label: "All", kind: "all" }, { scope: `${PLEX}:tag:1`, label: "Movies" }, { scope: `${PLEX}:tag:2`, label: "Kids" }]);
  });

  it("shows a group only the sessions from its libraries, keeping the answer's shape", async () => {
    expect((await kid.post(`/api/widgets/${widget}/actions/sessions`).send({ service: PLEX })).body).toEqual({ data: { MediaContainer: { Metadata: [] } } });
    expect((await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [{ groupId: family, scope: `${PLEX}:tag:2` }] })).status).toBe(204);
    expect((await kid.post(`/api/widgets/${widget}/actions/sessions`).send({ service: PLEX })).body)
      .toEqual({ data: { MediaContainer: { Metadata: [{ title: "Cartoon", librarySectionID: "2" }] } } });
  });
});
