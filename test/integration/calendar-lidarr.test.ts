/**
 * Purpose: Integration tests for the calendar's Lidarr source, against a fake Lidarr, on every database.
 * Responsibilities: The albums action asks /api/v1/calendar with the key header and includeArtist; only the declared
 *                   fields reach the browser; tag rules filter albums per group by the artist's tags; Lidarr's tags
 *                   are listed for the data filters.
 * Dependencies: vitest, ../support/fake-arr, ../support/test-instance, ../support/test-databases, ../support/widget-packages, ../support/secrets
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeArr } from "../support/fake-arr.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { calendarManifest, packageBase64 } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const FAN = { username: "fan", password: "staple kettle orbit" };
const ENTRY = "33333333-3333-4333-8333-333333333333";
const QUERY = { start: "2030-01-01T00:00:00Z", end: "2030-02-01T00:00:00Z" };

describe(`the calendar's Lidarr source on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let lidarr: FakeArr;
  let admin: supertest.Agent;
  let fan: supertest.Agent;
  let widget = "";
  let family = "";

  beforeAll(async () => {
    lidarr = await FakeArr.start({ kind: "lidarr", apiKey: "lidarr-key-0004", tags: [{ id: 3, label: "family" }], items: [
      { id: 1, title: "Kids Songs", releaseDate: "2030-01-10T00:00:00Z", monitored: true, statistics: { percentOfTracks: 0, sizeOnDisk: 12 }, artist: { artistName: "The Choir", tags: [3], path: "/music/choir" } },
      { id: 2, title: "Loud Album", releaseDate: "2030-01-12T00:00:00Z", monitored: true, statistics: { percentOfTracks: 100 }, artist: { artistName: "The Band", tags: [] } },
    ] });
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    family = ((await admin.post("/api/admin/groups").send({ key: "family", name: "Family" })).body as { id: string }).id;
    const user = (await admin.post("/api/admin/users").send(FAN)).body as { id: string };
    expect((await admin.put(`/api/admin/groups/${family}/members/${user.id}`).send({})).status).toBe(204);
    fan = instance.agent();
    expect((await fan.post("/api/auth/login").send(FAN)).status).toBe(200);
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
    const secret = { id: await testedSecret(admin, { name: "Lidarr key", service: "lidarr", credential: { type: "key", value: "lidarr-key-0004" }, allowedOrigins: [lidarr.url] }) };
    const created = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Music", allowGroups: [family], settings: { services: [{ id: ENTRY, name: "Lidarr", kind: "lidarr", url: lidarr.url, secretId: secret.id }] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    widget = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await lidarr.stop();
  });

  it("lists Lidarr's tags for the data filters", async () => {
    const sections = (await admin.get(`/api/admin/widgets/${widget}/scopes`)).body as { options: { label: string }[]; error?: string }[];
    expect(sections.map((section) => section.error)).toEqual([undefined]);
    expect(sections.flatMap((section) => section.options.map((option) => option.label))).toEqual(expect.arrayContaining(["No tag", "family"]));
  });

  it("shows each group only the albums its tag rules allow, with only the declared fields", async () => {
    // No rule yet: the group sees nothing from this service.
    expect(((await fan.post(`/api/widgets/${widget}/actions/albums`).send({ service: ENTRY, query: QUERY })).body as { data: unknown[] }).data).toEqual([]);
    expect((await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [{ groupId: family, scope: `${ENTRY}:tag:3` }] })).status).toBe(204);
    const response = await fan.post(`/api/widgets/${widget}/actions/albums`).send({ service: ENTRY, query: QUERY });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect((response.body as { data: unknown[] }).data).toEqual([
      { id: 1, title: "Kids Songs", releaseDate: "2030-01-10T00:00:00Z", monitored: true, statistics: { percentOfTracks: 0 }, artist: { artistName: "The Choir", tags: [3] } },
    ]);
    const asked = lidarr.requests.filter((request) => request.path === "/api/v1/calendar").at(-1);
    expect(asked?.apiKey).toBe("lidarr-key-0004");
    expect(asked?.query.get("includeArtist")).toBe("true");
  });
});
