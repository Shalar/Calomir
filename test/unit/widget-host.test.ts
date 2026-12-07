/**
 * Purpose: Unit tests for the widget host's pure parts: manifest contract, package reader, parameters, projection,
 *          the tag data filter, the response cache, the bridge's message checks, and the theme variables list.
 * Dependencies: vitest, fflate, src/widgets/host/*, frontend/src/widgets/widget-bridge (guards only)
 */
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { InvalidInputError } from "../../src/errors/app-errors.js";
import { buildBody, buildQuery } from "../../src/widgets/host/call-params.js";
import { projectFields } from "../../src/widgets/host/field-projection.js";
import { ResponseCache } from "../../src/widgets/host/response-cache.js";
import { applyDataFilters, unsetScope, valueScope, type DataFilter } from "../../src/widgets/host/data-filters.js";
import { settingsSchemaFor, widgetManifestSchema, type WidgetManifest } from "../../src/widgets/host/widget-manifest.js";
import { readWidgetPackage } from "../../src/widgets/host/widget-package-reader.js";
import { calendarManifest, writerManifest } from "../support/widget-packages.js";

const calendar = widgetManifestSchema.parse(calendarManifest());
const writer = widgetManifestSchema.parse(writerManifest());
const action = (manifest: WidgetManifest, name: string): WidgetManifest["actions"][number] => {
  const found = manifest.actions.find((candidate) => candidate.name === name);
  if (found === undefined) {
    throw new Error(`no action ${name}`);
  }
  return found;
};
const issues = (value: unknown): string => {
  const result = widgetManifestSchema.safeParse(value);
  return result.success ? "" : result.error.issues.map((issue) => issue.message).join(" | ");
};

describe("widget manifest", () => {
  it("accepts the calendar and defaults actions to read", () => {
    expect(action(calendar, "sonarrTags").access).toBe("read");
    expect(action(writer, "refresh").access).toBe("write");
  });

  it("refuses unsafe or inconsistent declarations", () => {
    const base = calendarManifest();
    expect(issues({ ...base, actions: [{ name: "x", service: "sonarr", access: "read", method: "PUT", path: "/api", fields: [] }] })).toContain("must be a GET, or a POST");
    expect(issues({ ...base, actions: [{ name: "x", service: "sonarr", access: "write", method: "POST", path: "/api", fields: [], cacheSeconds: 10 }] })).toContain("can't be cached");
    expect(issues({ ...base, actions: [{ name: "x", service: "plex", method: "GET", path: "/api", fields: [] }] })).toContain("isn't declared in services");
    expect(issues({ ...base, actions: [{ name: "x", service: "sonarr", method: "GET", path: "/api?apikey=1", fields: [] }] })).toContain("Paths are fixed");
    expect(issues({ ...base, actions: [{ name: "x", service: "sonarr", method: "GET", path: "/api", fields: ["id"], filters: [{ name: "tag", label: "Tags", value: "tags", options: { action: "nope", id: "id", label: "label" } }] }] })).toContain("which isn't in its fields");
    expect(issues({ ...base, extra: true })).not.toBe("");
    expect(issues({ ...base, actions: [{ name: "x", service: "sonarr", method: "GET", path: "calendar", fields: [] }] })).toContain("Paths are fixed");
    const services = base["services"] as Record<string, Record<string, unknown>>;
    expect(issues({ ...base, services: { ...services, ics: { ...services["ics"], secretScheme: "Bearer" } } })).toContain("secretScheme");
    expect(issues({ ...base, services: { ...services, sonarr: { ...services["sonarr"], secretScheme: "Basic" } } })).not.toBe("");
  });

  it("lets an action call the service address itself, with a Bearer token (Home Assistant)", () => {
    expect(action(calendar, "haEvents").path).toBe("");
    expect(calendar.services["homeassistant"]?.secret).toMatchObject({ type: "key", header: "Authorization", format: "Bearer {secret}" });
    expect(calendar.services["homeassistant"]?.url).toBe("full");
  });

  it("builds a settings schema from the manifest, with defaults and service entries", () => {
    const schema = settingsSchemaFor(calendar);
    const entry = { id: "11111111-1111-4111-8111-111111111111", name: "S", kind: "sonarr", url: "http://sonarr.lan:8989/", secretId: "22222222-2222-4222-8222-222222222222" };
    expect(schema.parse({ services: [entry] })).toEqual({ services: [{ ...entry, url: "http://sonarr.lan:8989" }], view: "month", days: 7, includeUnmonitored: false });
    expect(schema.safeParse({ services: [] }).success).toBe(false);
    expect(schema.safeParse({ services: [{ id: "11111111-1111-4111-8111-111111111111", name: "S", kind: "plex", url: "http://x:1", secretId: "11111111-1111-4111-8111-111111111111" }] }).success).toBe(false);
    expect(schema.safeParse({ services: [{ id: "11111111-1111-4111-8111-111111111111", name: "S", kind: "sonarr", url: "http://u:p@x:1", secretId: "11111111-1111-4111-8111-111111111111" }] }).success).toBe(false);
    expect(schema.safeParse({ services: [entry], secret: "x" }).success).toBe(false);
  });
});

describe("widget package reader", () => {
  const zip = (files: Record<string, string>): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
  const good = { "manifest.json": readFileSync("test/fixtures/widgets/calendar/manifest.json", "utf8"), "ui/index.html": "<!doctype html>", "ui/assets/app.js": "1" };

  it("reads a good package and hashes it", () => {
    const read = readWidgetPackage(zip(good));
    expect([...read.files.keys()].sort()).toEqual(["assets/app.js", "index.html"]);
    expect(read.files.get("assets/app.js")?.contentType).toBe("text/javascript; charset=utf-8");
    expect(read.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses traversal, odd files, a missing entry and zip bombs", () => {
    const problems = (files: Record<string, string>): string => {
      try {
        readWidgetPackage(zip(files));
        return "";
      } catch (error: unknown) {
        return error instanceof InvalidInputError ? [error.message, ...error.issues].join(" ") : "other";
      }
    };
    expect(problems({ ...good, "ui/../x.js": "1" })).toContain("plain names");
    expect(problems({ ...good, "other/x.js": "1" })).toContain("only manifest.json and files under ui/");
    expect(problems({ ...good, "ui/x.exe": "1" })).toContain("file type isn't allowed");
    expect(problems({ "manifest.json": good["manifest.json"], "ui/app.js": "1" })).toContain("ui/index.html isn't in the package");
    expect(problems({ "ui/index.html": "x" })).toContain("no manifest.json");
    expect(problems({ ...good, "ui/big.js": "a".repeat(11 * 1024 * 1024) })).toContain("is larger than"); // each file has its own limit now
  });
});

describe("call parameters", () => {
  const episodes = action(calendar, "episodes");

  it("adds fixed values and checks types", () => {
    expect(buildQuery(episodes, { start: "2030-01-01T00:00:00.000Z", unmonitored: false }).toString()).toBe("start=2030-01-01T00%3A00%3A00.000Z&unmonitored=false&includeSeries=true");
    expect(() => buildQuery(episodes, { includeSeries: "false" })).toThrow(InvalidInputError);
    expect(() => buildQuery(episodes, { start: "tomorrow" })).toThrow(InvalidInputError);
    expect(() => buildQuery(episodes, { apikey: "x" })).toThrow(InvalidInputError);
    expect(buildBody(action(writer, "refresh"), { name: "RefreshSeries" })).toEqual({ name: "RefreshSeries" });
    expect(() => buildBody(action(writer, "refresh"), { name: "DeleteSeries" })).toThrow(InvalidInputError);
  });
});

describe("field projection", () => {
  it("keeps declared primitives only, through arrays", () => {
    const data = [{ id: 1, title: "T", overview: "secret", series: { title: "S", tags: [1, 2], path: "/tv", images: [{ url: "x" }] } }];
    expect(projectFields(data, ["id", "title", "series.title", "series.tags", "series.images"])).toEqual([{ id: 1, title: "T", series: { title: "S", tags: [1, 2] } }]);
    expect(projectFields({ a: { b: 1 } }, ["a"])).toEqual({});
  });

  it("takes snake_case and hyphenated names, and a manifest's paths can't reach Object.prototype", () => {
    expect(projectFields({ user_id: 1, "download-dir": "/x", other: 2 }, ["user_id", "download-dir"])).toEqual({ user_id: 1, "download-dir": "/x" });
    expect(projectFields({ constructor: { prototype: { polluted: 1 } } }, ["constructor.prototype.polluted", "__proto__.polluted"])).toEqual({ constructor: { prototype: { polluted: 1 } } });
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect((Object as unknown as Record<string, unknown>)["prototype"]).toBe(Object.prototype);
    expect(Object.keys(Object.prototype)).toEqual([]);
  });
});

describe("tag data filter", () => {
  const filter: DataFilter = { name: "tag", label: "Tags", value: "series.tags", options: { action: "t", id: "id", label: "label" }, unset: true };
  const items = [{ series: { tags: [1] } }, { series: { tags: [2] } }, { series: { tags: [] } }, { series: {} }, "junk"];

  it("shows only granted tags, untagged only when granted, and fails closed", () => {
    expect(applyDataFilters([filter], items, "e1", [new Set([valueScope("e1", "tag", 1)])])).toEqual([{ series: { tags: [1] } }]);
    expect(applyDataFilters([filter], items, "e1", [new Set([unsetScope("e1", "tag")])])).toEqual([{ series: { tags: [] } }]);
    expect(applyDataFilters([filter], items, "e1", [new Set([valueScope("e2", "tag", 1)])])).toEqual([]);
    expect(applyDataFilters([{ ...filter, unset: false }], items, "e1", [new Set([unsetScope("e1", "tag")])])).toEqual([]);
    expect(applyDataFilters([filter], "not items", "e1", [new Set([valueScope("e1", "tag", 1)])])).toEqual([]);
    expect(applyDataFilters([filter], items, "e1", [])).toEqual([]);
  });
});

describe("response cache", () => {
  it("expires entries, ignores zero-second caching and clears", async () => {
    const cache = new ResponseCache();
    const key = ResponseCache.keyOf("svc", "a", { b: "1", a: "2" });
    expect(key).toBe(ResponseCache.keyOf("svc", "a", { a: "2", b: "1" }));
    cache.set(key, [1], 0);
    expect(cache.get(key)).toBeUndefined();
    cache.set(key, [1], 1);
    expect(cache.get(key)).toEqual([1]);
    cache.clear();
    expect(cache.get(key)).toBeUndefined();
    cache.set(key, [1], 0.001);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(cache.get(key)).toBeUndefined();
  });
});
