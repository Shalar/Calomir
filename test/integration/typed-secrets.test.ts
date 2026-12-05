/**
 * Purpose: Integration tests for typed secrets, on every database.
 * Responsibilities: A key reaches its service inside the manifest's format, a login as HTTP Basic; a widget can't
 *                   be saved with a secret of the wrong type; a secret's type can't change; a private address takes
 *                   its own origin and never reaches the audit log; the one-time upgrade makes secrets used by
 *                   calendar feeds private addresses.
 * Dependencies: vitest, node:http, @diademwom/db, ../../src/db/database-opener, ../../src/system/data-upgrades,
 *               ../support/test-instance, ../support/test-databases, ../support/widget-packages
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DatabaseConnector } from "@diademwom/db";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DatabaseOpener } from "../../src/db/database-opener.js";
import { DataUpgrades } from "../../src/system/data-upgrades.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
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
    // Answers with the Authorization header it got, so the tests see exactly what Calomir sent.
    service = createServer((request, response) => {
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

  const create = async (body: Record<string, unknown>): Promise<string> => {
    const response = await admin.post("/api/admin/secrets").send(body);
    expect(response.status).toBe(201);
    return (response.body as { id: string }).id;
  };
  const addWidget = (kind: string, secretId: string): supertest.Test => admin.post("/api/admin/widgets").send({
    type: "signin", title: `Sign-in ${kind}`, allowGroups: [administrators], settings: { services: [{ id: ENTRY, name: kind, kind, url: origin, secretId }] },
  });

  it("sends a key inside its format and a login as HTTP Basic, to tests and calls alike", async () => {
    const key = await create({ type: "key", name: "Media key", value: "abc123", allowedOrigins: [origin] });
    const login = await create({ type: "login", name: "Torrent login", username: "me", password: "pa:ss", allowedOrigins: [origin] });
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "signin", kind: "media", url: origin, secretId: key })).status).toBe(200);
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "signin", kind: "torrent", url: origin, secretId: login })).status).toBe(200);

    const media = (await addWidget("media", key).expect(201)).body as { id: string };
    const torrent = (await addWidget("torrent", login).expect(201)).body as { id: string };
    const called = await admin.post(`/api/widgets/${media.id}/actions/whoami`).send({ service: ENTRY });
    expect(called.body).toEqual({ data: { auth: "MediaBrowser Token=\"abc123\"" } });
    const basic = await admin.post(`/api/widgets/${torrent.id}/actions/whoamiLogin`).send({ service: ENTRY });
    expect(basic.body).toEqual({ data: { auth: `Basic ${Buffer.from("me:pa:ss").toString("base64")}` } });
  });

  it("refuses a secret of the wrong type for a service, when saving and when testing", async () => {
    const key = await create({ type: "key", name: "Not a login", value: "abc", allowedOrigins: [origin] });
    const saved = await addWidget("torrent", key);
    expect(saved.status).toBe(403);
    expect(JSON.stringify(saved.body)).toContain("needs a username and password");
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "signin", kind: "torrent", url: origin, secretId: key })).status).toBe(403);
  });

  it("keeps a secret's type, and lists types without values", async () => {
    const key = await create({ type: "key", name: "Typed", value: "abc", allowedOrigins: [origin] });
    const changed = await admin.put(`/api/admin/secrets/${key}`).send({ type: "login", name: "Typed", description: "", allowedOrigins: [origin], username: "a", password: "b" });
    expect(changed.status).toBe(400);
    const listed = ((await admin.get("/api/admin/secrets")).body as { name: string; type: string }[]).find((secret) => secret.name === "Typed");
    expect(listed?.type).toBe("key");
    expect(JSON.stringify((await admin.get("/api/admin/secrets")).body)).not.toContain("abc123");
    const choices = (await admin.get("/api/admin/widgets/secrets")).body as { name: string; type: string }[];
    expect(choices.find((choice) => choice.name === "Typed")).toMatchObject({ type: "key" });
  });

  it("gives a private address its own origin and keeps the address out of the audit log", async () => {
    const id = await create({ type: "address", name: "Feed", address: "https://cal.example/private/t0ken-path.ics" });
    const listed = ((await admin.get("/api/admin/secrets")).body as { id: string; allowedOrigins: string[] }[]).find((secret) => secret.id === id);
    expect(listed?.allowedOrigins).toEqual(["https://cal.example"]);
    expect((await admin.put(`/api/admin/secrets/${id}`).send({ type: "address", name: "Feed", description: "", address: "https://other.example/private/n3w-path.ics" })).status).toBe(204);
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

  it("makes secrets used by calendar feeds private addresses, once", async () => {
    // As before typed secrets: a feed address stored as a plain key, used by a calendar feed entry.
    const feed = await create({ type: "address", name: "Old feed", address: `${origin}/private/old.ics` });
    const sonarr = await create({ type: "key", name: "Old sonarr", value: "abc", allowedOrigins: [origin] });
    const saved = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Old calendar", allowGroups: [], settings: { services: [
        { id: "77777777-7777-4777-8777-777777777777", name: "Family", kind: "ics", url: origin, secretId: feed },
        { id: "88888888-8888-4888-8888-888888888888", name: "Sonarr", kind: "sonarr", url: origin, secretId: sonarr },
      ] },
    });
    expect(saved.status).toBe(201);
    const opener = new DatabaseOpener(new DatabaseConnector(), "migrations");
    const orm = await opener.connect(database.url);
    try {
      const em = orm.em.fork();
      const q = (name: string): string => (testDialect === "mariadb" ? `\`${name}\`` : `"${name}"`);
      await em.getConnection().execute(`update ${q("calomir_secret")} set ${q("type")} = 'key'`);
      await em.getConnection().execute(`delete from ${q("calomir_system_state")} where ${q("key")} = 'upgrade.2026-12.secretTypes'`);
      await new DataUpgrades().run(em);
      const rows = await em.getConnection().execute<{ id: string; type: string }[]>(`select ${q("id")} as id, ${q("type")} as type from ${q("calomir_secret")} where ${q("id")} in ('${feed}', '${sonarr}')`);
      expect(Object.fromEntries(rows.map((row) => [row.id, row.type]))).toEqual({ [feed]: "address", [sonarr]: "key" });
    } finally {
      await orm.close(true);
    }
  });

  it("adds each address a service already uses under one of its secret's origins to that secret, once", async () => {
    const calendar = `${origin}/api/calendars/calendar.family`;
    const ha = await create({ type: "key", name: "Old HA", value: "abc", allowedOrigins: [origin, calendar] });
    const saved = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Old HA calendar", allowGroups: [], settings: { services: [
        { id: "99999999-9999-4999-8999-999999999999", name: "Family", kind: "homeassistant", url: calendar, secretId: ha },
      ] },
    });
    expect(saved.status).toBe(201);
    const opener = new DatabaseOpener(new DatabaseConnector(), "migrations");
    const orm = await opener.connect(database.url);
    try {
      const em = orm.em.fork();
      const q = (name: string): string => (testDialect === "mariadb" ? `\`${name}\`` : `"${name}"`);
      // As before: the secret listed only the origin, which then allowed any path on it.
      await em.getConnection().execute(`update ${q("calomir_secret")} set ${q("allowed_origins")} = '${JSON.stringify([origin])}' where ${q("id")} = '${ha}'`);
      await em.getConnection().execute(`delete from ${q("calomir_system_state")} where ${q("key")} = 'upgrade.2026-12.secretAddresses'`);
      await new DataUpgrades().run(em);
      await new DataUpgrades().run(em);
    } finally {
      await orm.close(true);
    }
    const listed = ((await admin.get("/api/admin/secrets")).body as { id: string; allowedOrigins: string[] }[]).find((secret) => secret.id === ha);
    expect(listed?.allowedOrigins).toEqual([origin, calendar]);
  });
});
