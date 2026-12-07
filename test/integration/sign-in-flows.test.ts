/**
 * Purpose: Integration tests for sign-ins at the service itself, on every database: Plex (a PIN approved on plex.tv,
 *          the token and Plex account read from it) and Jellyfin Quick Connect (a code entered in a Jellyfin app,
 *          then an access token). The token is tried before it's saved; the Plex account is linked on the widget's
 *          Tautulli for people views, and unlinked on sign-out; only the person who started a flow can follow it.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testedSecret } from "../support/secrets.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { flowsManifest, packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ANN = { username: "ann", password: "staple kettle orbit" };
const BOB = { username: "bob", password: "lantern meadow quartz" };
const ENTRIES = { plex: "f1111111-1111-4111-8111-111111111111", jellyfin: "f2222222-2222-4222-8222-222222222222", tautulli: "f3333333-3333-4333-8333-333333333333" };

async function serve(handler: (request: IncomingMessage, response: ServerResponse, body: string) => void): Promise<{ readonly server: Server; readonly url: string }> {
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => { body += chunk.toString(); });
    request.on("end", () => { handler(request, response, body); });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` };
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
}

describe(`sign-ins at the service on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  const servers: Server[] = [];
  let admin: supertest.Agent;
  let ann: supertest.Agent;
  let bob: supertest.Agent;
  let widget = "";
  const state = { plexApproved: false, jellyfinApproved: false, quickConnect: true, deviceIds: [] as string[], plexClients: [] as string[] };

  beforeAll(async () => {
    const plexTv = await serve((request, response) => {
      state.plexClients.push(String(request.headers["x-plex-client-identifier"] ?? ""));
      if (request.method === "POST" && request.url === "/api/v2/pins?strong=true") {
        json(response, 201, { id: 42, code: "PINCODE" });
      } else if (request.url === "/api/v2/pins/42") {
        json(response, 200, { id: 42, code: "PINCODE", authToken: state.plexApproved ? "plex-token-ann" : null });
      } else if (request.url === "/api/v2/user" && request.headers["x-plex-token"] === "plex-token-ann") {
        json(response, 200, { id: 777, username: "ann" });
      } else {
        json(response, 404, {});
      }
    });
    const plex = await serve((request, response) => {
      json(response, request.headers["x-plex-token"] === "plex-token-ann" ? 200 : 401, { machineIdentifier: "pms" });
    });
    const jellyfin = await serve((request, response, body) => {
      const auth = request.headers.authorization ?? "";
      const device = /DeviceId="([^"]+)"/.exec(auth)?.[1];
      if (request.url === "/QuickConnect/Initiate" && request.method === "POST") {
        state.deviceIds.push(device ?? "");
        if (state.quickConnect) {
          json(response, 200, { Secret: "qc-secret", Code: "123456", Authenticated: false });
        } else {
          json(response, 401, {});
        }
      } else if (request.url === "/QuickConnect/Connect?secret=qc-secret") {
        json(response, 200, { Secret: "qc-secret", Code: "123456", Authenticated: state.jellyfinApproved });
      } else if (request.url === "/Users/AuthenticateWithQuickConnect" && (JSON.parse(body) as { Secret?: string }).Secret === "qc-secret") {
        json(response, 200, { AccessToken: "jf-token", User: { Id: "jf-user-1" } });
      } else if (request.url === "/System/Info") {
        json(response, auth === "MediaBrowser Token=\"jf-token\"" ? 200 : 401, { ServerName: "jf" });
      } else {
        json(response, 404, {});
      }
    });
    const tautulli = await serve((_request, response) => { json(response, 200, { response: { result: "success" } }); });
    servers.push(plexTv.server, plex.server, jellyfin.server, tautulli.server);
    database = await createFreshDatabase();
    instance = await TestInstance.start({ plexTvUrl: plexTv.url });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    await admin.post("/api/auth/login").send(ADMIN).expect(200);
    const family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    for (const user of [ANN, BOB]) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      await admin.put(`/api/admin/groups/${family}/members/${created.id}`).send({}).expect(204);
    }
    await admin.post("/api/admin/widget-packages").send({ data: packageBase64(flowsManifest()) }).expect(201);
    await admin.put("/api/admin/widget-packages/media").send({ enabled: true }).expect(204);
    const secret = await testedSecret(admin, { name: "Tautulli key", service: "tautulli", credential: { type: "key", value: "t-key" }, allowedOrigins: [tautulli.url] });
    const created = await admin.post("/api/admin/widgets").send({ type: "media", title: "Media", allowGroups: [family], settings: { services: [
      { id: ENTRIES.plex, name: "Plex", kind: "plex", url: plex.url },
      { id: ENTRIES.jellyfin, name: "Jellyfin", kind: "jellyfin", url: jellyfin.url },
      { id: ENTRIES.tautulli, name: "Tautulli", kind: "tautulli", url: tautulli.url, secretId: secret },
    ] } });
    expect(created.status).toBe(201);
    widget = (created.body as { id: string }).id;
    ann = instance.agent();
    await ann.post("/api/auth/login").send(ANN).expect(200);
    bob = instance.agent();
    await bob.post("/api/auth/login").send(BOB).expect(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await Promise.all(servers.map(async (server) => new Promise<void>((resolve) => { server.close(() => { resolve(); }); })));
  });

  const start = (agent: supertest.Agent, entry: string): supertest.Test => agent.post(`/api/widgets/${widget}/sign-ins/${entry}/flow`).send({});
  const follow = (agent: supertest.Agent, entry: string, flowId: string): supertest.Test => agent.get(`/api/widgets/${widget}/sign-ins/${entry}/flow/${flowId}`);
  const links = async (): Promise<{ userId: string; serviceEntryId: string; externalId: string }[]> =>
    (await admin.get(`/api/admin/widgets/${widget}/linked-accounts`)).body as { userId: string; serviceEntryId: string; externalId: string }[];

  it("lists which services have a flow", async () => {
    const view = (await ann.get(`/api/widgets/${widget}/sign-ins`)).body as { services: { entryId: string; flow?: string }[] };
    expect(view.services.map((service) => [service.entryId, service.flow])).toEqual([[ENTRIES.plex, "plex"], [ENTRIES.jellyfin, "jellyfin"]]);
  });

  it("signs in with Plex: approved on Plex's page, the token tried and saved, the Plex account linked on Tautulli", async () => {
    const started = (await start(ann, ENTRIES.plex).expect(201)).body as { flowId: string; status: string; url: string };
    expect(started.status).toBe("waiting");
    expect(started.url).toMatch(/^https:\/\/app\.plex\.tv\/auth#\?clientID=[0-9a-f]{32}&code=PINCODE&/);
    // Plex's PIN id stays on the server: the browser gets only the page to approve on.
    expect(Object.keys(started).sort()).toEqual(["flowId", "status", "url"]);
    // Nobody else can follow it.
    await follow(bob, ENTRIES.plex, started.flowId).expect(404);
    expect(((await follow(ann, ENTRIES.plex, started.flowId).expect(200)).body as { status: string }).status).toBe("waiting");
    state.plexApproved = true;
    expect(((await follow(ann, ENTRIES.plex, started.flowId).expect(200)).body as { status: string }).status).toBe("done");
    expect((await ann.post(`/api/widgets/${widget}/actions/identity`).send({ service: ENTRIES.plex })).body).toEqual({ data: { machineIdentifier: "pms" } });
    const annId = ((await admin.get("/api/admin/users")).body as { id: string; username: string }[]).find((user) => user.username === "ann")?.id;
    expect((await links()).map((link) => [link.userId, link.serviceEntryId, link.externalId])).toEqual([[annId, ENTRIES.tautulli, "777"]]);
    // The flow is over: following it again finds nothing.
    await follow(ann, ENTRIES.plex, started.flowId).expect(404);
    expect(new Set(state.plexClients).size).toBe(1);
  });

  it("signs out of Plex, removing the link its sign-in made", async () => {
    await ann.delete(`/api/widgets/${widget}/sign-ins/${ENTRIES.plex}`).send({}).expect(204);
    expect(await links()).toEqual([]);
  });

  it("signs in with Jellyfin Quick Connect, with a device id of each person's own", async () => {
    const started = (await start(ann, ENTRIES.jellyfin).expect(201)).body as { flowId: string; code: string };
    expect(started.code).toBe("123456");
    expect(Object.keys(started).sort()).toEqual(["code", "flowId", "status"]);
    expect(((await follow(ann, ENTRIES.jellyfin, started.flowId).expect(200)).body as { status: string }).status).toBe("waiting");
    state.jellyfinApproved = true;
    expect(((await follow(ann, ENTRIES.jellyfin, started.flowId).expect(200)).body as { status: string }).status).toBe("done");
    expect((await ann.post(`/api/widgets/${widget}/actions/info`).send({ service: ENTRIES.jellyfin })).body).toEqual({ data: { ServerName: "jf" } });
    await start(bob, ENTRIES.jellyfin).expect(201);
    expect(state.deviceIds).toHaveLength(2);
    expect(state.deviceIds[0]).not.toBe(state.deviceIds[1]);
  });

  it("says plainly when Quick Connect is off, and refuses a flow for a service without one", async () => {
    state.quickConnect = false;
    const refused = await start(bob, ENTRIES.jellyfin);
    expect(refused.status).toBe(502);
    expect(JSON.stringify(refused.body)).toContain("Quick Connect is turned off");
    await start(ann, ENTRIES.tautulli).expect(404);
  });
});
