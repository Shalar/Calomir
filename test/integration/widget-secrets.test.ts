/**
 * Purpose: Integration tests that widget secrets never leak, on every database.
 * Responsibilities: Seed a canary API key, drive every widget, secret and package route, including failures (the
 *                   service answering 401 or 500 with the key in its body, redirecting, timing out), then search every
 *                   response body and header, every server log line and the audit log for the canary. Also: a redirect
 *                   is never followed, so the key never reaches the redirect target.
 * Dependencies: supertest, ../support/test-instance, ../support/test-databases, ../support/fake-arr,, ../support/secrets
 *               ../support/widget-packages
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { FakeArr } from "../support/fake-arr.js";
import { CapturingLogger, TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { calendarManifest, packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const CANARY = "LEAKCANARY-7f3a9c2e51d84b06";
const NEW_CANARY = "LEAKCANARY-second-value-99";
const ENTRY = "11111111-1111-4111-8111-111111111111";

describe(`widget secrets never leak on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let sonarr: FakeArr;
  let elsewhere: FakeArr;
  const logger = new CapturingLogger();
  const seen: string[] = [];
  let widget = "";
  let secret = "";

  /** Sends a request and keeps everything that came back. */
  const call = async (request: supertest.Test): Promise<supertest.Response> => {
    const response = await request;
    seen.push(response.text, JSON.stringify(response.headers));
    return response;
  };
  const episodes = (): supertest.Test => admin.post(`/api/widgets/${widget}/actions/episodes`).send({ service: ENTRY, query: { start: "2030-01-06T00:00:00.000Z", end: "2030-01-13T00:00:00.000Z" } });

  beforeAll(async () => {
    sonarr = await FakeArr.start({ kind: "sonarr", apiKey: CANARY, tags: [{ id: 1, label: "family" }], items: [] });
    elsewhere = await FakeArr.start({ kind: "sonarr", apiKey: "other", tags: [], items: [] });
    database = await createFreshDatabase();
    instance = await TestInstance.start({ logger });
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    await call(admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest()) }));
    await call(admin.put("/api/admin/widget-packages/calendar").send({ enabled: true }));
    secret = await testedSecret(admin, { name: "Sonarr key", service: "sonarr", credential: { type: "key", value: CANARY }, allowedOrigins: [sonarr.url] });
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const created = await call(admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Calendar", allowGroups: [groups.find((group) => group.key === "administrators")?.id],
      settings: { services: [{ id: ENTRY, name: "Sonarr", kind: "sonarr", url: sonarr.url, secretId: secret }] },
    }));
    widget = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await Promise.all([sonarr.stop(), elsewhere.stop()]);
  });

  it("sends the key to the service, in its header", async () => {
    expect((await call(episodes())).status).toBe(200);
    expect(sonarr.requests.at(-1)?.apiKey).toBe(CANARY);
    expect(sonarr.requests.at(-1)?.query.has("apikey")).toBe(false);
  });

  it("reports service errors without their bodies", async () => {
    sonarr.misbehave = { kind: "status", status: 500, body: `boom: your key is ${CANARY}` };
    const failed = await call(admin.post(`/api/widgets/${widget}/actions/sonarrTags`).send({ service: ENTRY }));
    expect(failed.status).toBe(502);
    expect((failed.body as { error: { message: string } }).error.message).toBe("Sonarr answered with HTTP 500.");
    sonarr.misbehave = { kind: "status", status: 401, body: CANARY };
    expect((await call(admin.post("/api/admin/widgets/service-test").send({ type: "calendar", kind: "sonarr", url: sonarr.url, secretId: secret }))).status).toBe(502);
  });

  it("never follows a redirect, so the key can't go elsewhere", async () => {
    sonarr.misbehave = { kind: "redirect", to: `${elsewhere.url}/api/v3/tag` };
    const redirected = await call(admin.post(`/api/widgets/${widget}/actions/sonarrTags`).send({ service: ENTRY }));
    expect(redirected.status).toBe(502);
    expect(elsewhere.requests).toEqual([]);
  });

  it("gives up on a service that doesn't answer", async () => {
    sonarr.misbehave = { kind: "hang" };
    const started = Date.now();
    const timedOut = await call(admin.post(`/api/widgets/${widget}/actions/sonarrTags`).send({ service: ENTRY }));
    expect(timedOut.status).toBe(502);
    expect((timedOut.body as { error: { message: string } }).error.message).toBe("Sonarr didn't answer in time.");
    expect(Date.now() - started).toBeLessThan(15_000);
    sonarr.misbehave = undefined;
  }, 20_000);

  it("won't send the key to an address the secret doesn't allow", async () => {
    const retargeted = await call(admin.put(`/api/admin/widgets/${widget}`).send({
      version: 1, settings: { services: [{ id: ENTRY, name: "Sonarr", kind: "sonarr", url: elsewhere.url, secretId: secret }] },
    }));
    expect(retargeted.status).toBe(403);
    expect(elsewhere.requests).toEqual([]);
  });

  it("sends a secret only from one of its listed addresses, path and all", async () => {
    // Tested where the fake answers, then narrowed to the path (edits don't need a test).
    const based = { id: await testedSecret(admin, { name: "Sonarr under a path", service: "sonarr", credential: { type: "key", value: CANARY }, allowedOrigins: [sonarr.url, `${sonarr.url}/sonarr/`] }) };
    await call(admin.put(`/api/admin/secrets/${based.id}`).send({ type: "key", name: "Sonarr under a path", description: "", allowedOrigins: [`${sonarr.url}/sonarr/`] }));
    const listed = (await call(admin.get("/api/admin/secrets"))).body as { id: string; allowedOrigins: string[] }[];
    expect(listed.find((candidate) => candidate.id === based.id)?.allowedOrigins).toEqual([`${sonarr.url}/sonarr`]);
    const test = (url: string): supertest.Test => admin.post("/api/admin/widgets/service-test").send({ type: "calendar", kind: "sonarr", url, secretId: based.id });
    // Sent (the fake answers 404 there, so the test fails with the service's answer, not a refusal).
    expect((await call(test(`${sonarr.url}/sonarr`))).status).toBe(502);
    for (const refused of [sonarr.url, `${sonarr.url}/sonarr/api`, `${sonarr.url}/sonarr-other`, `${sonarr.url}/other/sonarr`]) {
      expect((await call(test(refused))).status).toBe(403);
    }
  });

  it("replaces a value without ever showing it, and the new one is used", async () => {
    await call(admin.put(`/api/admin/secrets/${secret}`).send({ type: "key", name: "Sonarr key", description: "", allowedOrigins: [sonarr.url], credential: { type: "key", value: NEW_CANARY } }));
    expect((await call(admin.post(`/api/widgets/${widget}/actions/sonarrTags`).send({ service: ENTRY }))).status).toBe(502);
    expect(sonarr.requests.at(-1)?.apiKey).toBe(NEW_CANARY);
    await call(admin.put(`/api/admin/secrets/${secret}`).send({ type: "key", name: "Sonarr key", description: "", allowedOrigins: [sonarr.url], credential: { type: "key", value: CANARY } }));
    expect((await call(admin.post(`/api/widgets/${widget}/actions/sonarrTags`).send({ service: ENTRY }))).status).toBe(200);
  });

  it("leaves no trace of either value in any response, log line or audit entry", async () => {
    for (const path of ["/api/admin/secrets", "/api/admin/widgets", "/api/admin/widgets/secrets", "/api/admin/widget-packages", `/api/admin/widgets/${widget}/scopes`, "/api/widgets", `/api/widgets/${widget}/start`, "/api/admin/audit", "/api/me"]) {
      expect((await call(admin.get(path))).status).toBeLessThan(500);
    }
    const everything = [...seen, ...logger.lines].join("\n");
    expect(everything).not.toContain(CANARY);
    expect(everything).not.toContain(NEW_CANARY);
    expect(logger.lines.length).toBeGreaterThan(0);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; details: unknown }[];
    expect(audit.some((entry) => entry.action === "secret.update")).toBe(true);
    expect(JSON.stringify(audit)).not.toContain("LEAKCANARY");
  });
});
