/**
 * Purpose: Integration tests for typed secrets, on every database.
 * Responsibilities: A key reaches its service inside the manifest's format, a login as HTTP Basic; a widget can't
 *                   be saved with a secret of the wrong type; only a secret whose test passed is saved; a secret's
 *                   type can't change; a template takes its own origin and its address never reaches the audit log.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/secrets,
 *               ../support/widget-packages
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret, type SecretDraft } from "../support/secrets.js";
import { calendarManifest, packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ENTRY = "66666666-6666-4666-8666-666666666666";

/** A widget whose two services sign in differently: a Jellyfin-style formatted key, and a username and password. */
function signInManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "signin", version: "1.0.0", title: "Sign-in", description: "Test widget with typed secrets.",
    services: {
      media: { label: "Media", url: "base", secret: { type: "key", label: "API key", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" }, testPath: "/whoami" },
      torrent: { label: "Torrent", url: "base", secret: { type: "login" }, testPath: "/whoami" },
    },
    settings: [{ type: "services", key: "services", label: "Servers", kinds: ["media", "torrent"], min: 1, max: 2 }],
    actions: [
      { name: "whoami", service: "media", method: "GET", path: "/whoami", fields: ["auth"] },
      { name: "whoamiLogin", service: "torrent", method: "GET", path: "/whoami", fields: ["auth"] },
    ],
    ui: { entry: "index.html" },
  };
}

describe(`typed secrets on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let service: Server;
  let origin = "";
  let admin: supertest.Agent;
  let administrators = "";

  beforeAll(async () => {
    // Answers with the Authorization header it got, so the tests see exactly what Calomir sent (and .ics paths with an
    // empty calendar).
    service = createServer((request, response) => {
      if ((request.url ?? "").endsWith(".ics")) {
        response.writeHead(200, { "content-type": "text/calendar" }).end("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n");
        return;
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ auth: request.headers.authorization ?? null, other: "dropped" }));
    });
    await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((service.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    administrators = ((await admin.get("/api/admin/groups")).body as { id: string; key: string | null }[]).find((group) => group.key === "administrators")?.id ?? "";
    for (const manifest of [signInManifest(), calendarManifest()]) {
      expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest) })).status).toBe(201);
      expect((await admin.put(`/api/admin/widget-packages/${String(manifest["id"])}`).send({ enabled: true })).status).toBe(204);
    }
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { service.close(() => { resolve(); }); });
  });

  /** The fake answers whatever it's sent, so every credential passes its test. */
  const create = async (draft: SecretDraft): Promise<string> => testedSecret(admin, draft);
  const addWidget = (kind: string, secretId: string): supertest.Test => admin.post("/api/admin/widgets").send({
    type: "signin", title: `Sign-in ${kind}`, allowGroups: [administrators], settings: { services: [{ id: ENTRY, name: kind, kind, url: origin, secretId }] },
  });

  it("sends a key inside its format and a login as HTTP Basic, to tests and calls alike", async () => {
    const key = await create({ name: "Media key", service: "media", credential: { type: "key", value: "abc123" }, allowedOrigins: [origin] });
    const login = await create({ name: "Torrent login", service: "torrent", credential: { type: "login", username: "me", password: "pa:ss" }, allowedOrigins: [origin] });
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "signin", kind: "media", url: origin, secretId: key })).status).toBe(200);
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "signin", kind: "torrent", url: origin, secretId: login })).status).toBe(200);

    const media = (await addWidget("media", key).expect(201)).body as { id: string };
    const torrent = (await addWidget("torrent", login).expect(201)).body as { id: string };
    const called = await admin.post(`/api/widgets/${media.id}/actions/whoami`).send({ service: ENTRY });
    expect(called.body).toEqual({ data: { auth: "MediaBrowser Token=\"abc123\"" } });
    const basic = await admin.post(`/api/widgets/${torrent.id}/actions/whoamiLogin`).send({ service: ENTRY });
    expect(basic.body).toEqual({ data: { auth: `Basic ${Buffer.from("me:pa:ss").toString("base64")}` } });
  });

  it("refuses a secret of the wrong pair for a service, when saving and when testing", async () => {
    const key = await create({ name: "Not a login", service: "media", credential: { type: "key", value: "abc" }, allowedOrigins: [origin] });
    const saved = await addWidget("torrent", key);
    expect(saved.status).toBe(403);
    expect(JSON.stringify(saved.body)).toContain("needs a username and password");
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "signin", kind: "torrent", url: origin, secretId: key })).status).toBe(403);
    // A key for another service (the calendar's Sonarr), though of the type this one takes, is refused too.
    const sonarrKey = await create({ name: "Sonarr's key", service: "sonarr", credential: { type: "key", value: "abc" }, allowedOrigins: [origin] });
    const mixed = await addWidget("media", sonarrKey);
    expect(mixed.status).toBe(403);
    expect(JSON.stringify(mixed.body)).toContain("is for sonarr");
  });

  it("only saves a secret whose test passed, for that service, value and address", async () => {
    const tested = await admin.post("/api/admin/secrets/test").send({ service: "media", address: origin, credential: { type: "key", value: "v1" } });
    expect(tested.status).toBe(200);
    const token = (tested.body as { token: string }).token;
    const save = (credential: Record<string, unknown>, service = "media", address = origin): supertest.Test =>
      admin.post("/api/admin/secrets").send({ name: `Tried ${String(Math.random())}`, service, credential, allowedOrigins: [origin, "http://other.example"], test: { token, address } });
    expect((await save({ type: "key", value: "v2" })).status).toBe(400);
    expect((await save({ type: "key", value: "v1" }, "torrent")).status).toBe(400);
    expect((await save({ type: "key", value: "v1" }, "media", "http://other.example")).status).toBe(400);
    expect((await save({ type: "key", value: "v1" })).status).toBe(201);
    expect((await admin.post("/api/admin/secrets/test").send({ service: "nothing", address: origin, credential: { type: "key", value: "v1" } })).status).toBe(400);
    expect((await admin.post("/api/admin/secrets/test").send({ service: "media", address: origin, credential: { type: "login", username: "a", password: "b" } })).status).toBe(400);
  });

  it("keeps a secret's type, and lists types without values", async () => {
    const key = await create({ name: "Typed", service: "media", credential: { type: "key", value: "abc" }, allowedOrigins: [origin] });
    const changed = await admin.put(`/api/admin/secrets/${key}`).send({ type: "login", name: "Typed", description: "", allowedOrigins: [origin], credential: { type: "login", username: "a", password: "b" } });
    expect(changed.status).toBe(400);
    const listed = ((await admin.get("/api/admin/secrets")).body as { name: string; type: string }[]).find((secret) => secret.name === "Typed");
    expect(listed?.type).toBe("key");
    expect(JSON.stringify((await admin.get("/api/admin/secrets")).body)).not.toContain("abc123");
    const choices = (await admin.get("/api/admin/widgets/secrets")).body as { name: string; type: string }[];
    expect(choices.find((choice) => choice.name === "Typed")).toMatchObject({ type: "key", service: "media" });
  });

  it("gives a template its own origin and keeps the address out of the audit log", async () => {
    const id = await create({ name: "Feed", service: "ics", credential: { type: "template", address: `${origin}/private/t0ken-path.ics` } });
    const listed = ((await admin.get("/api/admin/secrets")).body as { id: string; allowedOrigins: string[] }[]).find((secret) => secret.id === id);
    expect(listed?.allowedOrigins).toEqual([origin]);
    expect((await admin.put(`/api/admin/secrets/${id}`).send({ type: "template", name: "Feed", description: "", credential: { type: "template", address: "https://other.example/private/n3w-path.ics" } })).status).toBe(204);
    const moved = ((await admin.get("/api/admin/secrets")).body as { id: string; allowedOrigins: string[] }[]).find((secret) => secret.id === id);
    expect(moved?.allowedOrigins).toEqual(["https://other.example"]);
    const audit = JSON.stringify((await admin.get("/api/admin/audit")).body);
    expect(audit).not.toContain("t0ken-path");
    expect(audit).not.toContain("n3w-path");
  });

  it("refuses a package that needs a newer Calomir, and installs one whose minimum is met", async () => {
    const newer = await admin.post("/api/admin/widget-packages").send({ data: packageBase64({ ...signInManifest(), id: "future", requires: { calomir: "99.0.0" } }) });
    expect(newer.status).toBe(400);
    expect(JSON.stringify(newer.body)).toContain("needs Calomir 99.0.0 or newer");
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64({ ...signInManifest(), id: "present", requires: { calomir: "1.0.0", other: "5.0.0" } }) })).status).toBe(201);
  });
});
