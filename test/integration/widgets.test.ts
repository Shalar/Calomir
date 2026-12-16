/**
 * Purpose: Integration tests for widgets on every database: packages, secrets, visibility, per-group data filtering,
 *          the shared cache, read-only guests and the action allowlist.
 * Responsibilities: Drive the real routes with fake Sonarr/Radarr servers: a calendar with a main Sonarr (family and
 *                   adult tags), an anime Sonarr and a Radarr; check who sees which releases.
 * Dependencies: supertest, ../support/test-instance, ../support/test-databases, ../support/fake-arr,, ../support/secrets
 *               ../support/widget-packages
 */
import type supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";
import { FakeArr } from "../support/fake-arr.js";
import { TestInstance } from "../support/test-instance.js";
import { testedSecret } from "../support/secrets.js";
import { calendarManifest, packageBase64, writerManifest } from "../support/widget-packages.js";

const ADMIN = { username: "admin", password: "correct horse battery" };
const KID = { username: "kid", password: "staple kettle orbit" };
const OTAKU = { username: "otaku", password: "velvet kettle orbit" };
const FROM = "2030-01-06T00:00:00.000Z";
const TO = "2030-01-13T00:00:00.000Z";

const episode = (id: number, title: string, series: string, tags: number[], day: number): Record<string, unknown> => ({
  id, seriesId: id, seasonNumber: 1, episodeNumber: id, title, airDateUtc: `2030-01-${String(day).padStart(2, "0")}T20:00:00Z`,
  hasFile: false, monitored: true, overview: "secret plot", series: { title: series, tags, path: "/tv/x" },
});

interface Episode { title: string; series: { title: string; tags: number[] }; overview?: string }

describe(`widgets on ${testDialect}`, () => {
  let database: FreshDatabase;
  let instance: TestInstance;
  let admin: supertest.Agent;
  let kid: supertest.Agent;
  let otaku: supertest.Agent;
  let main: FakeArr;
  let anime: FakeArr;
  let radarr: FakeArr;
  const ids: Record<string, string> = {};
  const entries = { main: "11111111-1111-4111-8111-111111111111", anime: "22222222-2222-4222-8222-222222222222", radarr: "33333333-3333-4333-8333-333333333333" };

  const run = (agent: supertest.Agent, widget: string, action: string, service: string, query: Record<string, unknown> = { start: FROM, end: TO }): supertest.Test =>
    agent.post(`/api/widgets/${widget}/actions/${action}`).send({ service, query });
  const titles = (response: supertest.Response): string[] => ((response.body as { data: Episode[] }).data).map((item) => item.title).sort();

  beforeAll(async () => {
    main = await FakeArr.start({ kind: "sonarr", apiKey: "main-key-0001", tags: [{ id: 1, label: "family" }, { id: 2, label: "adults" }], items: [
      episode(1, "Family Ep", "Family Show", [1], 7), episode(2, "Adult Ep", "Adult Show", [2], 8), episode(3, "Untagged Ep", "Plain Show", [], 9),
    ] });
    anime = await FakeArr.start({ kind: "sonarr", apiKey: "anime-key-0002", tags: [{ id: 1, label: "anime" }], items: [episode(10, "Anime Ep", "Anime Show", [1], 7)] });
    radarr = await FakeArr.start({ kind: "radarr", apiKey: "radarr-key-0003", tags: [{ id: 5, label: "family" }], items: [
      { id: 100, title: "Family Film", year: 2030, inCinemas: "2030-01-08T00:00:00Z", hasFile: false, tags: [5] },
      { id: 101, title: "Other Film", year: 2030, digitalRelease: "2030-01-09T00:00:00Z", hasFile: false, tags: [] },
    ] });
    database = await createFreshDatabase();
    instance = await TestInstance.start();
    await instance.completeSetup(database.url, ADMIN);
    admin = instance.agent();
    expect((await admin.post("/api/auth/login").send(ADMIN)).status).toBe(200);
    for (const [key, name] of [["family", "Family"], ["animeFans", "Anime fans"]] as const) {
      ids[key] = ((await admin.post("/api/admin/groups").send({ key: key.toLowerCase(), name })).body as { id: string }).id;
    }
    for (const [user, groups] of [[KID, ["family"]], [OTAKU, ["family", "animeFans"]]] as const) {
      const created = (await admin.post("/api/admin/users").send(user)).body as { id: string };
      for (const group of groups) {
        expect((await admin.put(`/api/admin/groups/${ids[group] ?? ""}/members/${created.id}`).send({})).status).toBe(204);
      }
    }
    kid = instance.agent();
    expect((await kid.post("/api/auth/login").send(KID)).status).toBe(200);
    otaku = instance.agent();
    expect((await otaku.post("/api/auth/login").send(OTAKU)).status).toBe(200);
    // Secrets are tested with a widget that takes them, so the calendar is installed for that, then removed: the
    // tests below install it as new.
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
    for (const [key, fake, value, service] of [["mainSecret", main, "main-key-0001", "sonarr"], ["animeSecret", anime, "anime-key-0002", "sonarr"], ["radarrSecret", radarr, "radarr-key-0003", "radarr"]] as const) {
      ids[key] = await testedSecret(admin, { name: key, service, credential: { type: "key", value }, allowedOrigins: [fake.url] });
    }
    expect((await admin.delete("/api/admin/widget-packages/calendar").send({})).status).toBe(204);
  });

  afterAll(async () => {
    await instance.stop();
    await database.dispose();
    await Promise.all([main.stop(), anime.stop(), radarr.stop()]);
  });

  it("only lets the right people manage packages, widgets and secrets", async () => {
    expect((await kid.get("/api/admin/widget-packages")).status).toBe(403);
    expect((await kid.get("/api/admin/secrets")).status).toBe(403);
    expect((await instance.agent().get("/api/admin/widgets")).status).toBe(401);
    const secrets = (await admin.get("/api/admin/secrets")).body as Record<string, unknown>[];
    expect(secrets.map((secret) => Object.keys(secret).sort())[0]).toEqual(["allowedOrigins", "choices", "description", "id", "name", "service", "type", "usedBy"]);
  });

  it("refuses broken packages and records the hash of a good one", async () => {
    const broken = await admin.post("/api/admin/widget-packages").send({ data: Buffer.from("not a zip").toString("base64") });
    expect(broken.status).toBe(400);
    const sneaky = await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest(), { "ui/index.html": "x", "ui/../escape.js": "x" }) });
    expect(sneaky.status).toBe(400);
    const wrongType = await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest(), { "ui/index.html": "x", "ui/tool.exe": "x" }) });
    expect((wrongType.body as { error: { issues: string[] } }).error.issues.join(" ")).toContain("file type isn't allowed");
    const badManifest = await admin.post("/api/admin/widget-packages").send({ data: packageBase64({ ...calendarManifest(), actions: [{ name: "x", service: "sonarr", access: "write", method: "POST", path: "/api", fields: [], cacheSeconds: 30 }] }) });
    expect(badManifest.status).toBe(400);
    const installed = await admin.post("/api/admin/widget-packages").send({ data: packageBase64(calendarManifest()) });
    expect(installed.status, JSON.stringify(installed.body)).toBe(201);
    const listed = (await admin.get("/api/admin/widget-packages")).body as { manifest: { id: string }; enabled: boolean; sha256: string | null; sourceRepo: string | null }[];
    expect(listed.map((pkg) => ({ id: pkg.manifest.id, enabled: pkg.enabled, sourceRepo: pkg.sourceRepo }))).toEqual([{ id: "calendar", enabled: false, sourceRepo: null }]);
    expect(listed[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("won't point a service at an address its secret doesn't allow", async () => {
    const response = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Sneaky", settings: { services: [{ id: entries.main, name: "Sonarr", kind: "sonarr", url: "http://evil.example:8989", secretId: ids["mainSecret"] }] },
      allowGroups: [],
    });
    expect(response.status).toBe(403);
    expect((response.body as { error: { message: string } }).error.message).toContain("may not be sent to http://evil.example:8989");
  });

  it("sets up a calendar; nothing runs until the package is approved", async () => {
    const created = await admin.post("/api/admin/widgets").send({
      type: "calendar", title: "Calendar", allowGroups: [ids["family"], ids["animeFans"]],
      settings: { days: 7, services: [
        { id: entries.main, name: "Sonarr", kind: "sonarr", url: main.url, secretId: ids["mainSecret"] },
        { id: entries.anime, name: "Anime Sonarr", kind: "sonarr", url: anime.url, secretId: ids["animeSecret"] },
        { id: entries.radarr, name: "Radarr", kind: "radarr", url: radarr.url, secretId: ids["radarrSecret"] },
      ] },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    ids["calendar"] = (created.body as { id: string }).id;
    expect((await kid.get("/api/widgets")).body).toEqual([]);
    expect((await admin.get(`/api/admin/widgets/${ids["calendar"] ?? ""}/scopes`)).status).toBe(403);
    // Its files aren't served until it's approved, either.
    const uiFile = (version: string): supertest.Test => instance.agent().get(`/api/widget-ui/calendar/${version}/index.html`);
    expect((await uiFile("1.10.0")).status).toBe(404);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
    expect((await uiFile("1.10.0")).status).toBe(200);
    const scopes = (await admin.get(`/api/admin/widgets/${ids["calendar"] ?? ""}/scopes`)).body as unknown;
    const all = (entry: string): unknown[] => [{ scope: `${entry}:tag~all`, label: "All", kind: "all" }, { scope: `${entry}:tag~none`, label: "None", kind: "unset" }];
    const section = (entryId: string, name: string, options: unknown[]): unknown => ({ key: `${entryId}:tag`, entryId, section: name, filter: "tag", label: "Tags", options: [...all(entryId), ...options] });
    expect(scopes).toEqual([
      section(entries.main, "Sonarr", [{ scope: `${entries.main}:tag:1`, label: "family" }, { scope: `${entries.main}:tag:2`, label: "adults" }]),
      section(entries.anime, "Anime Sonarr", [{ scope: `${entries.anime}:tag:1`, label: "anime" }]),
      section(entries.radarr, "Radarr", [{ scope: `${entries.radarr}:tag:5`, label: "family" }]),
    ]);
    const rules = [
      { groupId: ids["family"], scope: `${entries.main}:tag:1` }, { groupId: ids["family"], scope: `${entries.main}:tag~none` },
      { groupId: ids["family"], scope: `${entries.radarr}:tag:5` }, { groupId: ids["animeFans"], scope: `${entries.anime}:tag:1` },
    ];
    expect((await admin.put(`/api/admin/widgets/${ids["calendar"] ?? ""}/scope-rules`).send({ rules })).status).toBe(204);
  });

  it("gives widgets their services without addresses or secrets", async () => {
    expect((await kid.get("/api/widgets")).body).toEqual([{ id: ids["calendar"], title: "Calendar", package: "calendar", ui: "/api/widget-ui/calendar/1.10.0/index.html", minHeight: 220, width: "full", maxHeight: null, ownSources: false, signIn: false }]);
    const start = (await kid.get(`/api/widgets/${ids["calendar"] ?? ""}/start`)).body as Record<string, unknown>;
    expect(start).toEqual({
      // The calendar keeps each viewer's hidden sources and last view in its storage.
      widget: { id: ids["calendar"], title: "Calendar" }, settings: { view: "month", days: 7, includeUnmonitored: false }, readonly: true, storage: true,
      services: [{ id: entries.main, name: "Sonarr", kind: "sonarr" }, { id: entries.anime, name: "Anime Sonarr", kind: "sonarr" }, { id: entries.radarr, name: "Radarr", kind: "radarr" }],
    });
    expect(JSON.stringify(start)).not.toContain(main.url);
  });

  it("filters each group's releases on the server, and only keeps declared fields", async () => {
    const calendar = ids["calendar"] ?? "";
    const kidMain = await run(kid, calendar, "episodes", entries.main);
    expect(titles(kidMain)).toEqual(["Family Ep", "Untagged Ep"]);
    expect(JSON.stringify(kidMain.body)).not.toContain("secret plot");
    expect(JSON.stringify(kidMain.body)).not.toContain("/tv/x");
    expect(titles(await run(kid, calendar, "episodes", entries.anime))).toEqual([]);
    expect(titles(await run(otaku, calendar, "episodes", entries.anime))).toEqual(["Anime Ep"]);
    expect(titles(await run(kid, calendar, "movies", entries.radarr))).toEqual(["Family Film"]);
    expect(main.requests.every((request) => request.apiKey === "main-key-0001")).toBe(true);
  });

  it("shares one upstream call between users, filtering each read", async () => {
    const before = main.count("/api/v3/calendar");
    const calendar = ids["calendar"] ?? "";
    const query = { start: "2030-01-07T00:00:00.000Z", end: TO };
    expect(titles(await run(kid, calendar, "episodes", entries.main, query))).toEqual(["Family Ep", "Untagged Ep"]);
    expect(titles(await run(otaku, calendar, "episodes", entries.main, query))).toEqual(["Family Ep", "Untagged Ep"]);
    expect(main.count("/api/v3/calendar")).toBe(before + 1);
  });

  it("refuses anything the manifest doesn't declare", async () => {
    const calendar = ids["calendar"] ?? "";
    expect((await run(kid, calendar, "deleteEverything", entries.main)).status).toBe(403);
    expect((await run(kid, calendar, "episodes", entries.main, { start: FROM, path: "/x" })).status).toBe(400);
    expect((await run(kid, calendar, "episodes", entries.main, { start: "next tuesday" })).status).toBe(400);
    expect((await run(kid, calendar, "episodes", entries.main, { includeSeries: "false" })).status).toBe(400);
    expect((await run(kid, calendar, "movies", entries.main)).status).toBe(403);
    expect((await run(kid, calendar, "episodes", "44444444-4444-4444-8444-444444444444")).status).toBe(403);
  });

  it("hides widgets from groups that aren't ticked", async () => {
    expect((await admin.put(`/api/admin/widgets/${ids["calendar"] ?? ""}`).send({ version: 1, allowGroups: [ids["animeFans"]] })).status).toBe(204);
    expect((await kid.get("/api/widgets")).body).toEqual([]);
    expect((await run(kid, ids["calendar"] ?? "", "episodes", entries.main)).status).toBe(404);
    expect((await otaku.get("/api/widgets")).body).toHaveLength(1);
    expect((await admin.put(`/api/admin/widgets/${ids["calendar"] ?? ""}`).send({ version: 2, allowGroups: [ids["family"], ids["animeFans"]] })).status).toBe(204);
    expect((await kid.get("/api/widgets")).body).toHaveLength(1);
  });

  it("keeps guests read-only, and other groups read-only until given write", async () => {
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(writerManifest()) })).status).toBe(201);
    expect((await admin.put("/api/admin/widget-packages/writer").send({ enabled: true })).status).toBe(204);
    const groups = (await admin.get("/api/admin/groups")).body as { id: string; key: string }[];
    const guestGroup = groups.find((group) => group.key === "guest")?.id ?? "";
    const created = await admin.post("/api/admin/widgets").send({
      type: "writer", title: "Writer", allowGroups: [guestGroup, ids["family"]],
      settings: { services: [{ id: entries.main, name: "Sonarr", kind: "sonarr", url: main.url, secretId: ids["mainSecret"] }] },
    });
    const writer = (created.body as { id: string }).id;
    const guest = instance.agent();
    expect(((await guest.get("/api/widgets")).body as { title: string }[]).map((widget) => widget.title)).toEqual(["Writer"]);
    expect(((await guest.get(`/api/widgets/${writer}/start`)).body as { readonly: boolean }).readonly).toBe(true);
    expect((await run(guest, writer, "tags", entries.main, {})).status).toBe(200);
    const write = await guest.post(`/api/widgets/${writer}/actions/refresh`).send({ service: entries.main, body: { name: "RefreshSeries" } });
    expect(write.status).toBe(403);
    expect(main.requests.some((request) => request.method === "POST")).toBe(false);
    // Signed-in groups are read only too, until given write.
    expect(((await kid.get(`/api/widgets/${writer}/start`)).body as { readonly: boolean }).readonly).toBe(true);
    expect((await kid.post(`/api/widgets/${writer}/actions/refresh`).send({ service: entries.main, body: { name: "RefreshSeries" } })).status).toBe(403);
    expect(main.requests.some((request) => request.method === "POST")).toBe(false);
    expect((await admin.put(`/api/admin/widgets/${writer}`).send({ version: 1, writeGroups: [guestGroup] })).status).toBe(400);
    expect((await admin.put(`/api/admin/widgets/${writer}`).send({ version: 1, writeGroups: [ids["family"]] })).status).toBe(204);
    const listed = ((await admin.get("/api/admin/widgets")).body as { id: string; writeGroups: string[]; allowGroups: string[] }[]).find((widget) => widget.id === writer);
    expect(listed?.writeGroups).toEqual([ids["family"]]);
    expect(listed?.allowGroups).toEqual(expect.arrayContaining([guestGroup, ids["family"]]));
    expect(((await kid.get(`/api/widgets/${writer}/start`)).body as { readonly: boolean }).readonly).toBe(false);
    expect(((await guest.get(`/api/widgets/${writer}/start`)).body as { readonly: boolean }).readonly).toBe(true);
    expect((await guest.post(`/api/widgets/${writer}/actions/refresh`).send({ service: entries.main, body: { name: "RefreshSeries" } })).status).toBe(403);
    const allowed = await kid.post(`/api/widgets/${writer}/actions/refresh`).send({ service: entries.main, body: { name: "RefreshSeries" } });
    expect(allowed.status).toBe(200);
    expect(main.requests.filter((request) => request.method === "POST").map((request) => JSON.parse(request.body) as unknown)).toEqual([{ name: "RefreshSeries" }]);
  });

  it("needs a new package version that asks for more approved before its widgets run again", async () => {
    // One more field kept from Sonarr's episodes: more than the approved version may see.
    const base = calendarManifest() as { actions: { name: string; fields: string[] }[] };
    const manifest = { ...base, version: "1.1.1", actions: base.actions.map((action) => (action.name === "episodes" ? { ...action, fields: [...action.fields, "overview"] } : action)) };
    expect((await admin.post("/api/admin/widget-packages").send({ data: packageBase64(manifest) })).status).toBe(201);
    expect((await run(kid, ids["calendar"] ?? "", "episodes", entries.main)).status).toBe(404);
    expect((await kid.get("/api/widgets")).body as unknown[]).toHaveLength(1);
    const uiFile = (): supertest.Test => instance.agent().get("/api/widget-ui/calendar/1.1.1/index.html");
    expect((await uiFile()).status).toBe(404);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
    expect((await run(kid, ids["calendar"] ?? "", "episodes", entries.main)).status).toBe(200);
    expect((await uiFile()).status).toBe(200);
    // A disabled package's files aren't served.
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: false })).status).toBe(204);
    expect((await uiFile()).status).toBe(404);
    expect((await admin.put("/api/admin/widget-packages/calendar").send({ enabled: true })).status).toBe(204);
    expect((await uiFile()).status).toBe(200);
  });

  it("won't delete a secret or package that's in use", async () => {
    const used = await admin.delete(`/api/admin/secrets/${ids["animeSecret"] ?? ""}`).send({});
    expect(used.status).toBe(409);
    expect((used.body as { error: { message: string } }).error.message).toContain("Calendar");
    expect((await admin.delete("/api/admin/widget-packages/calendar").send({})).status).toBe(409);
  });

  it("drops rules for deleted tags on save, but keeps the rules of a service that didn't answer", async () => {
    const calendar = ids["calendar"] ?? "";
    /** Replacing a key empties the shared response cache, so the next listing asks the services again. */
    const forgetCachedTags = async (): Promise<void> => {
      expect((await admin.put(`/api/admin/secrets/${ids["mainSecret"] ?? ""}`).send({ type: "key", name: "mainSecret", description: "", allowedOrigins: [main.url], credential: { type: "key", value: "main-key-0001" } })).status).toBe(204);
    };
    const savedRules = async (): Promise<{ groupId: string; scope: string }[]> =>
      ((await admin.get("/api/admin/widgets")).body as { id: string; scopeRules: { groupId: string; scope: string }[] }[]).find((widget) => widget.id === calendar)?.scopeRules ?? [];
    const scopeOf = (entry: string, tag?: number): string => (tag === undefined ? `${entry}:tag~none` : `${entry}:tag:${String(tag)}`);
    const rule = (group: string, scope: string): { groupId: string; scope: string } => ({ groupId: ids[group] ?? "", scope });

    // Someone deletes the "adults" tag in the main Sonarr, and the anime Sonarr is down.
    main.tags = [{ id: 1, label: "family" }];
    anime.misbehave = { kind: "status", status: 503 };
    await forgetCachedTags();
    const sections = (await admin.get(`/api/admin/widgets/${calendar}/scopes`)).body as { entryId: string; options: { scope: string }[]; error?: string }[];
    expect(sections.map((section) => [section.entryId, section.error, section.options.length])).toEqual([
      [entries.main, undefined, 3], [entries.anime, "Anime Sonarr answered with HTTP 503.", 0], [entries.radarr, undefined, 3],
    ]);

    // Saving (say, after changing only Radarr's rules) keeps the offline service's rules and the live tags' rules.
    const unknownEntry = "44444444-4444-4444-8444-444444444444";
    const sent = [
      rule("family", scopeOf(entries.main, 1)), rule("family", scopeOf(entries.main)), rule("family", scopeOf(entries.main, 2)),
      rule("animeFans", scopeOf(entries.anime, 1)), rule("family", scopeOf(entries.radarr)), rule("family", scopeOf(unknownEntry, 1)),
    ];
    expect((await admin.put(`/api/admin/widgets/${calendar}/scope-rules`).send({ rules: sent })).status).toBe(204);
    const kept = [rule("family", scopeOf(entries.main, 1)), rule("family", scopeOf(entries.main)), rule("animeFans", scopeOf(entries.anime, 1)), rule("family", scopeOf(entries.radarr))];
    expect(await savedRules()).toEqual(expect.arrayContaining(kept));
    expect(await savedRules()).toHaveLength(kept.length);
    const audit = (await admin.get("/api/admin/audit")).body as { action: string; details: unknown }[];
    // MariaDB keeps event times to the second, so look among the scope-rule events rather than at the first.
    expect(audit.filter((entry) => entry.action === "widget.scopeRules").map((entry) => entry.details)).toContainEqual({ rules: 4, pruned: 2 });
    expect((await run(otaku, calendar, "episodes", entries.anime)).status).toBe(502);

    // Once the anime Sonarr is back, its rule still works.
    anime.misbehave = undefined;
    await forgetCachedTags();
    expect(titles(await run(otaku, calendar, "episodes", entries.anime))).toEqual(["Anime Ep"]);
    // And when it answers, its rules are checked too: a tag it no longer lists is dropped.
    anime.tags = [];
    await forgetCachedTags();
    expect((await admin.put(`/api/admin/widgets/${calendar}/scope-rules`).send({ rules: kept })).status).toBe(204);
    expect((await savedRules()).map((saved) => saved.scope)).not.toContain(scopeOf(entries.anime, 1));
  });

  it("sizes a widget on Home as the admin chooses, else as the manifest asks (by its settings)", async () => {
    const calendar = ids["calendar"] ?? "";
    const current = async (): Promise<{ version: number; width: string | null; maxHeight: number | null }> => {
      const found = ((await admin.get("/api/admin/widgets")).body as { id: string; version: number; width: string | null; maxHeight: number | null }[]).find((widget) => widget.id === calendar);
      if (found === undefined) {
        throw new Error("calendar missing");
      }
      return found;
    };
    const shown = async (): Promise<unknown> => ((await kid.get("/api/widgets")).body as { id: string; width: string; maxHeight: number | null }[])
      .filter((widget) => widget.id === calendar).map(({ width, maxHeight }) => ({ width, maxHeight }));
    expect(await current()).toMatchObject({ width: null, maxHeight: null });
    expect(await shown()).toEqual([{ width: "full", maxHeight: null }]);

    expect((await admin.put(`/api/admin/widgets/${calendar}`).send({ version: (await current()).version, width: "wide", maxHeight: 600 })).status).toBe(204);
    expect(await current()).toMatchObject({ width: "wide", maxHeight: 600 });
    expect(await shown()).toEqual([{ width: "wide", maxHeight: 600 }]);

    // Out of range, or not a width: refused, naming the field.
    const tooLow = await admin.put(`/api/admin/widgets/${calendar}`).send({ version: (await current()).version, maxHeight: 50 });
    expect(tooLow.status).toBe(400);
    expect((tooLow.body as { error: { fields: { path: string; code: string }[] } }).error.fields).toContainEqual(expect.objectContaining({ path: "maxHeight", code: "too_small" }));
    expect((await admin.put(`/api/admin/widgets/${calendar}`).send({ version: (await current()).version, width: "huge" })).status).toBe(400);

    // Back to automatic: the manifest's width again.
    expect((await admin.put(`/api/admin/widgets/${calendar}`).send({ version: (await current()).version, width: null, maxHeight: null })).status).toBe(204);
    expect(await shown()).toEqual([{ width: "full", maxHeight: null }]);
  });
});
