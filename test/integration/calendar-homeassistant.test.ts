/**
 * Purpose: Integration tests for the calendar's Home Assistant source, against a fake Home Assistant, on every database.
 * Responsibilities: The service address is the calendar's full address (with its entity) and the secret is the access
 *                   token, sent only as "Authorization: Bearer <token>" to an origin the secret allows; events come
 *                   back projected to the declared fields for the asked range; the token never reaches the browser; a
 *                   wrong token gives the usual service error.
 * Dependencies: vitest, node:http, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { calendarManifest, packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const ENTRY = "66666666-6666-4666-8666-666666666666";
const TOKEN = "ha-long-lived-t0ken";
const EVENTS = [
  { summary: "Dentist", start: { dateTime: "2030-01-07T09:00:00+01:00" }, end: { dateTime: "2030-01-07T10:00:00+01:00" }, location: "Main St", description: "kept private", uid: "dentist", recurrence_id: null, rrule: null },
  { summary: "Holiday", start: { date: "2030-01-20" }, end: { date: "2030-01-23" }, uid: "holiday" },
];

describe(`the calendar's Home Assistant source on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let homeAssistant: Server;
  let origin = "";
  let admin: supertest.Agent;
  let widget = "";
  const asked: { url: string; authorization: string | undefined }[] = [];

  beforeAll(async () => {
    homeAssistant = createServer((request, response) => {
      asked.push({ url: request.url ?? "", authorization: request.headers.authorization });
      const url = new URL(request.url ?? "/", "http://ha");
      if (request.headers.authorization !== `Bearer ${TOKEN}`) {
        response.writeHead(401).end();
      } else if (url.pathname === "/api/calendars/calendar.family" && url.searchParams.has("start") && url.searchParams.has("end")) {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(EVENTS));
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => homeAssistant.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((homeAssistant.address() as AddressInfo).port)}`;
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await new Promise<void>((resolve) => { homeAssistant.close(() => { resolve(); }); });
  });

  const secret = async (name: string, value: string): Promise<string> =>
    testedSecret(admin, { name, service: "homeassistant", credential: { type: "key", value }, allowedOrigins: [`${origin}/api/calendars/calendar.family`] });
  const groups = async (): Promise<string[]> => ((await admin.get("/api/admin/groups")).body as { id: string; key: string }[]).filter((group) => group.key === "administrators").map((group) => group.id);

  it("reads the calendar at its full address with the token as a Bearer header", async () => {
    const token = await secret("Home Assistant", TOKEN);
    const created = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Family", allowGroups: await groups(),
      settings: { services: [{ id: ENTRY, name: "Family", kind: "homeassistant", url: `${origin}/api/calendars/calendar.family`, secretId: token }] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
    const events = await admin.post(`/api/widgets/${widget}/actions/haEvents`).send({ service: ENTRY, query: { start: "2030-01-01T00:00:00Z", end: "2030-02-01T00:00:00Z" } });
    expect(events.status, JSON.stringify(events.body)).toBe(200);
    expect((events.body as { data: unknown }).data).toEqual([
      { summary: "Dentist", start: { dateTime: "2030-01-07T09:00:00+01:00" }, end: { dateTime: "2030-01-07T10:00:00+01:00" }, location: "Main St", uid: "dentist" },
      { summary: "Holiday", start: { date: "2030-01-20" }, end: { date: "2030-01-23" }, uid: "holiday" },
    ]);
    const call = asked.at(-1);
    expect(call?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(call?.url).toMatch(/^\/api\/calendars\/calendar\.family\?start=2030-01-01T00%3A00%3A00Z&end=2030-02-01T00%3A00%3A00Z$/);
    expect(JSON.stringify(events.body)).not.toContain(TOKEN);
    expect(JSON.stringify((await admin.get("/api/widgets")).body)).not.toContain(TOKEN);
  });

  it("never saves a wrong token: its test is refused, and a made-up test token too", async () => {
    // A wrong token never gets saved: its test is refused, with the service's answer and without the token.
    const tested = await admin.post("/api/admin/secrets/test").send({ service: "homeassistant", address: `${origin}/api/calendars/calendar.family`, credential: { type: "key", value: "not-the-token" } });
    expect(tested.status).toBe(502);
    expect(JSON.stringify(tested.body)).toContain("refused this credential (HTTP 401)");
    expect(JSON.stringify(tested.body)).not.toContain("not-the-token");
    const saved = await admin.post("/api/admin/secrets").send({ name: "Wrong token", service: "homeassistant", credential: { type: "key", value: "not-the-token" }, allowedOrigins: [`${origin}/api/calendars/calendar.family`], test: { token: "1999999999999.xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", address: `${origin}/api/calendars/calendar.family` } });
    expect(saved.status).toBe(400);
  });
});
