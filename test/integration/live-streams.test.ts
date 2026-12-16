/**
 * Purpose: Integration tests for widgets' live streams on every database: a fake service pushing server-sent events,
 *          through Calomir, to the people who may see the widget.
 * Responsibilities: Check that Calomir connects with the entry's secret, tells watchers only of changes (not other
 *                   messages), that a call made after a change isn't answered from the cache filled before it, and
 *                   that someone who can't see the widget is told the stream is unavailable and hears nothing.
 * Dependencies: node:http, supertest (types), ../support/test-instance, ../support/test-databases, ../support/secrets,
 *               ../support/widget-packages
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testedSecret } from "../support/secrets.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { packageBase64, writerManifest } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const KID = { username: "kid", password: "staple kettle orbit" };
const STRANGER = { username: "stranger", password: "velvet kettle orbit" };
const KEY = "live-key-0001";
const ENTRY = "44444444-4444-4444-8444-444444444444";

/** A Sonarr-like service: tags whose label changes with `version`, and an event stream for those who bring the key. */
class FakeLive {
  public version = 0;
  public readonly streams: ServerResponse[] = [];
  private constructor(private readonly server: Server, public readonly url: string) {}

  public static async start(): Promise<FakeLive> {
    const made: { fake?: FakeLive } = {};
    const server = createServer((request: IncomingMessage, response: ServerResponse) => {
      if (request.headers["x-api-key"] !== KEY) {
        response.writeHead(401).end();
      } else if (request.url === "/api/v3/tag") {
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify([{ id: 1, label: `t${String(made.fake?.version ?? 0)}` }]));
      } else if (request.url === "/events") {
        response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
        response.write(": hello\n\n");
        made.fake?.streams.push(response);
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    const fake = new FakeLive(server, `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`);
    made.fake = fake;
    return fake;
  }

  public push(event: string): void {
    this.streams.forEach((stream) => { stream.write(`event: ${event}\ndata: {"n":1}\n\n`); });
  }

  public async stop(): Promise<void> {
    this.streams.forEach((stream) => { stream.end(); });
    await new Promise<void>((resolve) => { this.server.close(() => { resolve(); }); });
  }
}

/** Follows an event stream as a newly signed-in viewer, over a real connection: the events so far, as "name data". */
async function follow(base: string, user: { username: string; password: string }, path: string): Promise<{ readonly events: string[]; stop(): void }> {
  const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(user) });
  expect(login.status).toBe(200);
  const cookie = login.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ");
  const events: string[] = [];
  const aborter = new AbortController();
  void (async (): Promise<void> => {
    try {
      const response = await fetch(`${base}${path}`, { headers: { Cookie: cookie, Accept: "text/event-stream" }, signal: aborter.signal });
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body ?? []) {
        buffer += decoder.decode(chunk, { stream: true });
        let end = buffer.indexOf("\n\n");
        while (end >= 0) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          if (event !== undefined && event !== "ping") {
            events.push(`${event} ${/^data: (.*)$/m.exec(block)?.[1] ?? ""}`);
          }
          end = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // Stopped.
    }
  })();
  return { events, stop: (): void => { aborter.abort(); } };
}

async function until(check: () => boolean, what: string, ms = 5000): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > ms) {
      throw new Error(`Timed out waiting for ${what}.`);
    }
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}

describe(`live streams on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let kid: supertest.Agent;
  let fake: FakeLive;
  let widget = "";
  /** A real listening server for the streams (the agents talk to the app directly). */
  let server: Server;
  let base = "";

  beforeAll(async () => {
    fake = await FakeLive.start();
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    server = createServer(instance.server.host.requestListener);
    await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    const family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    for (const user of [KID, STRANGER]) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      if (user === KID) {
        expect((await admin.put(`/api/admin/groups/${family}/members/${created.id}`).send({})).status).toBe(204);
      }
    }
    kid = instance.agent();
    expect((await kid.post("/api/auth/login").send(KID)).status).toBe(200);

    const writer = writerManifest() as { actions: Record<string, unknown>[] };
    const manifest = {
      ...writer,
      // Cached for a minute: only a change from the stream should make a fresh answer.
      actions: writer.actions.map((action) => (action["name"] === "tags" ? { ...action, cacheSeconds: 60 } : action)),
      streams: [{ name: "feed", service: "sonarr", protocol: "events", path: "/events", changes: { field: "event", values: ["changed"] }, refresh: ["tags"], minSeconds: 0.25 }],
    };
    const installed = await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest) });
    expect(installed.status, JSON.stringify(installed.body)).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/writer").send({ enabled: true })).status).toBe(204);
    const secret = await testedSecret(admin, { name: "live", service: "sonarr", credential: { type: "key", value: KEY }, allowedOrigins: [fake.url] });
    const created = await admin.post("/api/admin/widgets").send({
      type: "writer", title: "Live", allowGroups: [family],
      settings: { services: [{ id: ENTRY, name: "Sonarr", kind: "sonarr", url: fake.url, secretId: secret }] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    await instance.stop();
    await database.dispose();
    await fake.stop();
  });

  it("tells a viewer when the service says something changed, and answers afresh", async () => {
    const tags = async (): Promise<string> => ((await kid.post(`/api/widgets/${widget}/actions/tags`).send({ service: ENTRY })).body as { data: { label: string }[] }).data[0]?.label ?? "";
    expect(await tags()).toBe("t0");
    const watching = await follow(base, KID, `/api/widgets/live?s=${widget}:feed:${ENTRY}`);
    await until(() => fake.streams.length === 1, "Calomir to connect with the key");
    fake.version = 1;
    fake.push("progress");
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(watching.events).toEqual([]);
    // Still the cached answer: nothing said it changed.
    expect(await tags()).toBe("t0");
    fake.push("changed");
    await until(() => watching.events.length === 1, "the change");
    expect(watching.events).toEqual([`changed ${JSON.stringify({ widget, stream: "feed", service: ENTRY })}`]);
    expect(await tags()).toBe("t1");
    watching.stop();
  });

  it("shares one connection, and tells someone who can't see the widget only that it's unavailable", async () => {
    const watching = await follow(base, KID, `/api/widgets/live?s=${widget}:feed:${ENTRY}`);
    const outsider = await follow(base, STRANGER, `/api/widgets/live?s=${widget}:feed:${ENTRY}&s=nonsense`);
    await until(() => outsider.events.length === 2, "the refusals");
    expect(outsider.events.map((event) => event.split(" ")[0])).toEqual(["unavailable", "unavailable"]);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    fake.push("changed");
    await until(() => watching.events.length === 1, "the change");
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(outsider.events).toHaveLength(2);
    expect(fake.streams.filter((stream) => !stream.writableEnded && !stream.destroyed)).toHaveLength(1);
    watching.stop();
    outsider.stop();
  });
});
