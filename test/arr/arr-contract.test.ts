/**
 * Purpose: Contract tests against real Sonarr, Radarr and Lidarr (npm run arr:up): the calendar's calls work on the
 *          pinned versions, and Calomir filters their data per group.
 * Responsibilities: Check X-Api-Key authentication and the shape of system/status, tag and calendar; add a tagged
 *                   series and movie (needs internet for their metadata; skipped with a reason when offline); then
 *                   read the calendar through Calomir as two users whose groups see different tags.
 * Dependencies: vitest, ../support/test-instance, ../support/test-databases (SQLite), ../support/widget-packages, ../support/secrets
 * Notes: Uses Firefly (TVDB 78874, aired 2002) and The Matrix (TMDB 603, 1999), added unmonitored with no searches,
 *        and asks for those dates. Container addresses and keys are the test values in docker-compose.arr.yml.
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, type FreshDatabase } from "../support/test-databases.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { calendarManifest, packageBase64 } from "../support/widget-packages.js";

const SONARR = { url: "http://127.0.0.1:18989", key: "calomirsonarrtestkey0000000000000" };
const RADARR = { url: "http://127.0.0.1:17878", key: "calomirradarrtestkey0000000000000" };
const LIDARR = { url: "http://127.0.0.1:18686", key: "calomirlidarrtestkey0000000000000" };
const ADMIN = { username: "admin", password: "correct horse battery" };
const FAN = { username: "fan", password: "staple kettle orbit" };
const OTHER = { username: "other", password: "velvet kettle orbit" };
const ENTRIES = { sonarr: "11111111-1111-4111-8111-111111111111", radarr: "22222222-2222-4222-8222-222222222222" };

async function api(service: { url: string; key: string }, path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${service.url}${path}`, {
    method: init.method ?? "GET",
    headers: { "X-Api-Key": service.key, "Content-Type": "application/json" },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === "" ? null : JSON.parse(text) as unknown };
}

const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value as Record<string, unknown>[] : []);

describe("Sonarr and Radarr contract", () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  const tags: Record<string, number> = {};

  beforeAll(async () => {
    for (const [service, label] of [[SONARR, "family"], [SONARR, "grown"], [RADARR, "family"]] as const) {
      const existing = list((await api(service, "/api/v3/tag")).body).find((tag) => tag["label"] === label);
      const id = existing?.["id"] ?? ((await api(service, "/api/v3/tag", { method: "POST", body: { label } })).body as { id: number }).id;
      tags[`${service === SONARR ? "sonarr" : "radarr"}:${label}`] = Number(id);
    }
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
  });

  it("needs the key, in the X-Api-Key header", async () => {
    for (const service of [SONARR, RADARR]) {
      expect((await fetch(`${service.url}/api/v3/system/status`)).status).toBe(401);
      const status = (await api(service, "/api/v3/system/status")).body as { appName: string; version: string };
      expect(status.version).toMatch(service === SONARR ? /^4\.0\.20\./ : /^6\.4\.4\./);
      expect(list((await api(service, "/api/v3/tag")).body).every((tag) => typeof tag["id"] === "number" && typeof tag["label"] === "string")).toBe(true);
      expect(Array.isArray((await api(service, "/api/v3/calendar?start=2030-01-01T00:00:00Z&end=2030-01-02T00:00:00Z")).body)).toBe(true);
    }
    // Lidarr speaks API v1, with the same key header, tags and calendar (the calendar's "albums" action).
    expect((await fetch(`${LIDARR.url}/api/v1/system/status`)).status).toBe(401);
    expect(((await api(LIDARR, "/api/v1/system/status")).body as { version: string }).version).toMatch(/^3\.1\.6\./);
    expect(list((await api(LIDARR, "/api/v1/tag")).body).every((tag) => typeof tag["id"] === "number" && typeof tag["label"] === "string")).toBe(true);
    expect(Array.isArray((await api(LIDARR, "/api/v1/calendar?start=2030-01-01T00:00:00Z&end=2030-01-02T00:00:00Z&includeArtist=true")).body)).toBe(true);
  });

  it("filters real calendar data per group through Calomir", async (context) => {
    // Add a series and a movie (metadata comes from the internet).
    const series = list((await api(SONARR, "/api/v3/series/lookup?term=tvdb:78874")).body)[0];
    const movie = list((await api(RADARR, "/api/v3/movie/lookup/tmdb?tmdbId=603").then((result) => ({ ...result, body: [result.body] }))).body)[0];
    if (series === undefined || movie === undefined || typeof series["title"] !== "string" || typeof movie["title"] !== "string") {
      context.skip("Sonarr or Radarr couldn't look up metadata (no internet?)");
      return;
    }
    for (const [service, folder] of [[SONARR, "/tv"], [RADARR, "/movies"]] as const) {
      if (list((await api(service, "/api/v3/rootfolder")).body).length === 0) {
        expect((await api(service, "/api/v3/rootfolder", { method: "POST", body: { path: folder } })).status).toBeLessThan(300);
      }
    }
    const sonarrProfile = list((await api(SONARR, "/api/v3/qualityprofile")).body)[0]?.["id"];
    const radarrProfile = list((await api(RADARR, "/api/v3/qualityprofile")).body)[0]?.["id"];
    if (list((await api(SONARR, "/api/v3/series")).body).length === 0) {
      const added = await api(SONARR, "/api/v3/series", { method: "POST", body: {
        ...series, qualityProfileId: sonarrProfile, rootFolderPath: "/tv", monitored: false, seasonFolder: true, tags: [tags["sonarr:family"]],
        addOptions: { searchForMissingEpisodes: false, monitor: "none" },
      } });
      expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
    }
    if (list((await api(RADARR, "/api/v3/movie")).body).length === 0) {
      const added = await api(RADARR, "/api/v3/movie", { method: "POST", body: {
        ...movie, qualityProfileId: radarrProfile, rootFolderPath: "/movies", monitored: false, tags: [tags["radarr:family"]], addOptions: { searchForMovie: false },
      } });
      expect(added.status, JSON.stringify(added.body)).toBeLessThan(300);
    }
    // Episodes are filled in by a background refresh: wait for one with an air date.
    const seriesId = list((await api(SONARR, "/api/v3/series")).body)[0]?.["id"];
    let aired: string | undefined;
    for (let attempt = 0; attempt < 60 && aired === undefined; attempt += 1) {
      aired = list((await api(SONARR, `/api/v3/episode?seriesId=${String(seriesId)}`)).body).map((episode) => episode["airDateUtc"]).find((date): date is string => typeof date === "string");
      if (aired === undefined) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    expect(aired).toBeDefined();
    const cinema = (list((await api(RADARR, "/api/v3/movie")).body)[0]?.["inCinemas"]);
    expect(typeof cinema).toBe("string");

    // Set Calomir up: secrets, the calendar, groups and tag rules.
    const groups: Record<string, string> = {};
    for (const key of ["family", "others"]) {
      groups[key] = ((await admin.post("/api/admin/groups").send({ key, name: key })).body as { id: string }).id;
    }
    for (const [user, group] of [[FAN, "family"], [OTHER, "others"]] as const) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      await admin.put(`/api/admin/groups/${groups[group] ?? ""}/members/${created.id}`).send({});
    }
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
    const secret = async (name: string, service: { url: string; key: string }): Promise<string> =>
      testedSecret(admin, { name, service: name.toLowerCase(), credential: { type: "key", value: service.key }, allowedOrigins: [service.url] });
    const widget = ((await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Calendar", allowGroups: [groups["family"], groups["others"]],
      settings: { includeUnmonitored: true, services: [
        { id: ENTRIES.sonarr, name: "Sonarr", kind: "sonarr", url: SONARR.url, secretId: await secret("Sonarr", SONARR) },
        { id: ENTRIES.radarr, name: "Radarr", kind: "radarr", url: RADARR.url, secretId: await secret("Radarr", RADARR) },
      ] },
    })).body as { id: string }).id;
    const sections = (await admin.get(`/api/admin/widgets/${widget}/scopes`)).body as { options: { scope: string; label: string }[]; error?: string }[];
    expect(sections.map((section) => section.error)).toEqual([undefined, undefined]);
    expect(sections.flatMap((section) => section.options).map((scope) => scope.label)).toEqual(expect.arrayContaining(["All", "None", "family", "grown"]));
    expect((await admin.put(`/api/admin/widgets/${widget}/scope-rules`).send({ rules: [
      { groupId: groups["family"], scope: `${ENTRIES.sonarr}:tag:${String(tags["sonarr:family"])}` },
      { groupId: groups["family"], scope: `${ENTRIES.radarr}:tag:${String(tags["radarr:family"])}` },
    ] })).status).toBe(204);

    // Read through Calomir as each user.
    const around = (iso: string): { start: string; end: string; unmonitored: boolean } => ({
      start: new Date(Date.parse(iso) - 24 * 3600 * 1000).toISOString(), end: new Date(Date.parse(iso) + 24 * 3600 * 1000).toISOString(), unmonitored: true,
    });
    for (const [user, expected] of [[FAN, 1], [OTHER, 0]] as const) {
      const agent = instance.agent();
      expect((await agent.post("/api/auth/login").send(user)).status).toBe(200);
      const episodes = (await agent.post(`/api/widgets/${widget}/actions/episodes`).send({ service: ENTRIES.sonarr, query: around(aired ?? "") })).body as { data: { series: { title: string } }[] };
      expect(episodes.data.length >= expected && (expected === 0 ? episodes.data.length === 0 : episodes.data.every((episode) => episode.series.title === series["title"]))).toBe(true);
      const movies = (await agent.post(`/api/widgets/${widget}/actions/movies`).send({ service: ENTRIES.radarr, query: around(String(cinema)) })).body as { data: { title: string }[] };
      expect(movies.data.map((item) => item.title)).toEqual(expected === 1 ? [movie["title"]] : []);
    }
  });
});
