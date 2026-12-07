/**
 * Purpose: Integration tests for the calendar's iCalendar feed source, on every database.
 * Responsibilities: The feed's private address lives in a secret and is fetched only at an origin the secret allows;
 *                   the host parses it (recurrences included) into the declared fields for the asked range; the address
 *                   never reaches the browser; a secret pointing elsewhere is refused; Test checks the feed parses.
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
const ENTRY = "55555555-5555-4555-8555-555555555555";
const FEED = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN",
  "BEGIN:VEVENT", "UID:bins", "SUMMARY:Bins", "LOCATION:Kerb", "DTSTART:20300107T070000Z", "DTEND:20300107T071500Z", "RRULE:FREQ=WEEKLY;COUNT=3", "END:VEVENT",
  "BEGIN:VEVENT", "UID:trip", "SUMMARY:Trip", "DTSTART;VALUE=DATE:20300120", "DTEND;VALUE=DATE:20300123", "END:VEVENT",
  "END:VCALENDAR"].join("\r\n");

describe(`the calendar's ICS feeds on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let feeds: Server;
  let origin = "";
  let admin: supertest.Agent;
  let widget = "";
  const asked: string[] = [];

  beforeAll(async () => {
    feeds = createServer((request, response) => {
      asked.push(request.url ?? "");
      if (request.url === "/private/s3cret-token.ics") {
        response.writeHead(200, { "content-type": "text/calendar" }).end(FEED);
      } else {
        response.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => feeds.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${String((feeds.address() as AddressInfo).port)}`;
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
    await new Promise<void>((resolve) => { feeds.close(() => { resolve(); }); });
  });

  /** A private address (a template with no fields): its own origin is the only one it may be fetched from. */
  const secret = async (name: string, address: string): Promise<string> =>
    testedSecret(admin, { name, service: "ics", credential: { type: "template", address } });

  it("tests the feed, then reads it as projected events for the range", async () => {
    const feedSecret = await secret("Family feed", `${origin}/private/s3cret-token.ics`);
    expect((await admin.post("/api/admin/widgets/service-test").send({ type: "calendar", kind: "ics", url: origin, secretId: feedSecret })).status).toBe(200);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const created = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Family", allowGroups: [groups.find((group) => group.key === "administrators")?.id],
      settings: { services: [{ id: ENTRY, name: "Family", kind: "ics", url: origin, secretId: feedSecret }] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
    const events = await admin.post(`/api/widgets/${widget}/actions/events`).send({ service: ENTRY, query: { start: "2030-01-01T00:00:00Z", end: "2030-02-01T00:00:00Z" } });
    expect(events.status, JSON.stringify(events.body)).toBe(200);
    const data = (events.body as { data: { summary: string; start: string; allDay: boolean; location: string | null }[] }).data;
    expect(data.map((event) => [event.summary, event.start])).toEqual([
      ["Bins", "2030-01-07T07:00:00.000Z"], ["Bins", "2030-01-14T07:00:00.000Z"], ["Trip", "2030-01-20"], ["Bins", "2030-01-21T07:00:00.000Z"],
    ]);
    expect(data[0]?.location).toBe("Kerb");
    expect(JSON.stringify(events.body)).not.toContain("s3cret-token");
    // The widget's service list in the browser carries names only, never the address.
    expect(JSON.stringify((await admin.get("/api/widgets")).body)).not.toContain("s3cret-token");
  });

  it("refuses a secret whose address is at another origin than the service", async () => {
    // Saved working, then moved elsewhere (an edit needs no test, and binds the secret to its new origin).
    const elsewhere = await secret("Elsewhere", `${origin}/private/s3cret-token.ics`);
    expect((await admin.put(`/api/admin/secrets/${elsewhere}`).send({ type: "template", name: "Elsewhere", description: "", credential: { type: "template", address: "https://calendar.example.com/private/x.ics" } })).status).toBe(204);
    const test = await admin.post("/api/admin/widgets/service-test").send({ type: "calendar", kind: "ics", url: origin, secretId: elsewhere });
    expect(test.status).toBe(403);
    expect(JSON.stringify(test.body)).not.toContain("calendar.example.com/private");
  });
});
