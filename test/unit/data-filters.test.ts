/**
 * Purpose: Unit tests for data filters: where items are (a list inside the answer, a map), single and list values,
 *          several filters on one action, per-group judging, "All" and "None", the choices from each kind of source,
 *          the rule names, and the manifest's checks.
 * Dependencies: vitest, ../../src/widgets/host (data-filters, widget-manifest), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { allScope, applyDataFilters, filterOptions, sectionOf, unsetScope, valueScope, type DataFilter } from "../../src/widgets/host/data-filters.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

const plex: DataFilter = { name: "library", label: "Libraries", items: "MediaContainer.Metadata", value: "librarySectionID", options: { action: "libraries", items: "MediaContainer.Directory", id: "key", label: "title" }, unset: true };

describe("data filters on a list inside the answer", () => {
  const answer = { MediaContainer: { size: 3, Metadata: [{ title: "Film", librarySectionID: "1" }, { title: "Cartoon", librarySectionID: "2" }, { title: "Clip", librarySectionID: null }] } };

  it("keeps the answer's shape and filters only the list", () => {
    expect(applyDataFilters([plex], answer, "e", [new Set([valueScope("e", "library", "2")])])).toEqual({ MediaContainer: { size: 3, Metadata: [{ title: "Cartoon", librarySectionID: "2" }] } });
    expect(applyDataFilters([plex], answer, "e", [new Set([unsetScope("e", "library")])])).toEqual({ MediaContainer: { size: 3, Metadata: [{ title: "Clip", librarySectionID: null }] } });
    expect(applyDataFilters([plex], answer, "e", [new Set([allScope("e", "library")])])).toEqual(answer);
  });

  it("fails closed on a missing list or unreadable values", () => {
    expect(applyDataFilters([plex], { MediaContainer: {} }, "e", [new Set([valueScope("e", "library", "1")])])).toEqual({ MediaContainer: { Metadata: [] } });
    expect(applyDataFilters([plex], { MediaContainer: { Metadata: [{ title: "Odd", librarySectionID: { id: 1 } }, { title: "Bare" }] } }, "e", [new Set([valueScope("e", "library", "1"), unsetScope("e", "library")])])).toEqual({ MediaContainer: { Metadata: [] } });
    expect(applyDataFilters([plex], "not an object", "e", [new Set([allScope("e", "library")])])).toEqual({ MediaContainer: { Metadata: [] } });
  });
});

describe("data filters on a map of items (Deluge's torrents by hash)", () => {
  const filters: DataFilter[] = [
    { name: "category", label: "Categories", items: "result.torrents", value: "label", options: { fromItems: true }, unset: true },
    { name: "state", label: "States", items: "result.torrents", value: "state", options: { fixed: [{ value: "Seeding", label: "Seeding" }, { value: "Downloading", label: "Downloading" }] }, unset: false },
  ];
  const answer = { result: { torrents: { aa: { label: "tv", state: "Seeding" }, bb: { label: "movies", state: "Downloading" }, cc: { label: "", state: "Seeding" } } }, error: null };

  it("keeps the map, with only the keys every filter allows", () => {
    const grants = new Set([valueScope("e", "category", "tv"), unsetScope("e", "category"), allScope("e", "state")]);
    expect(applyDataFilters(filters, answer, "e", [grants])).toEqual({ result: { torrents: { aa: { label: "tv", state: "Seeding" }, cc: { label: "", state: "Seeding" } } }, error: null });
  });

  it("shows nothing to a group with no choice in one of the filters", () => {
    expect(applyDataFilters(filters, answer, "e", [new Set([allScope("e", "category")])])).toEqual({ result: { torrents: {} }, error: null });
  });

  it("judges each group on its own: two groups' rules never add up", () => {
    const tvOnly = new Set([valueScope("e", "category", "tv"), allScope("e", "state")]);
    const downloadingOnly = new Set([allScope("e", "category"), valueScope("e", "state", "Downloading")]);
    expect(applyDataFilters(filters, answer, "e", [tvOnly, downloadingOnly])).toEqual({ result: { torrents: { aa: { label: "tv", state: "Seeding" }, bb: { label: "movies", state: "Downloading" } } }, error: null });
    const tvAndDownloading = new Set([valueScope("e", "category", "tv"), valueScope("e", "state", "Downloading")]);
    expect(applyDataFilters(filters, answer, "e", [tvAndDownloading])).toEqual({ result: { torrents: {} }, error: null });
  });

  it("doesn't let an item's key become anything but a plain key", () => {
    const hostile = JSON.parse('{"result":{"torrents":{"__proto__":{"label":"tv","state":"Seeding"}}}}') as unknown;
    const kept = applyDataFilters(filters, hostile, "e", [new Set([allScope("e", "category"), allScope("e", "state")])]) as { result: { torrents: object } };
    expect(Object.keys(kept.result.torrents)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(kept.result.torrents)).toBe(Object.prototype);
  });
});

describe("values", () => {
  const filter: DataFilter = { name: "flag", label: "Flags", value: "flags", options: { fixed: [{ value: "true", label: "Yes" }] }, unset: false };

  it("reads one value or a list, and true/false as text", () => {
    const items = [{ flags: ["a", "b"] }, { flags: 3 }, { flags: true }, { flags: [] }];
    expect(applyDataFilters([filter], items, "e", [new Set([valueScope("e", "flag", "b"), valueScope("e", "flag", 3), valueScope("e", "flag", "true")])])).toEqual([{ flags: ["a", "b"] }, { flags: 3 }, { flags: true }]);
  });
});

describe("choices", () => {
  it("comes from a list of objects, with All and None first", () => {
    const options = filterOptions(plex, "e", { MediaContainer: { Directory: [{ key: "1", title: "Films" }, { key: "2", title: "" }, { key: "1", title: "Again" }, { title: "No key" }] } });
    expect(options).toEqual([
      { scope: "e:library~all", label: "All", kind: "all" },
      { scope: "e:library~none", label: "None", kind: "unset" },
      { scope: "e:library:1", label: "Films" },
      { scope: "e:library:2", label: "2" },
    ]);
  });

  it("comes from plain values, a map's keys, the items themselves, or a fixed list", () => {
    const strings: DataFilter = { name: "category", label: "Categories", value: "category", options: { action: "categories" }, unset: false };
    expect(filterOptions(strings, "e", ["tv", "movies"]).map((option) => option.scope)).toEqual(["e:category~all", "e:category:tv", "e:category:movies"]);
    expect(filterOptions(strings, "e", { tv: { savePath: "/x" }, movies: { savePath: "/y" } }).map((option) => option.label)).toEqual(["All", "tv", "movies"]);
    const mapped: DataFilter = { ...strings, options: { action: "categories", id: "name", label: "name" } };
    expect(filterOptions(mapped, "e", { a: { name: "tv" } }).map((option) => option.scope)).toEqual(["e:category~all", "e:category:tv"]);
    const found: DataFilter = { ...strings, items: "torrents", value: "labels", options: { fromItems: true } };
    expect(filterOptions(found, "e", { torrents: [{ labels: ["b", "a"] }, { labels: ["a"] }, { labels: "c" }] }).map((option) => option.label)).toEqual(["All", "b", "a", "c"]);
    const fixed: DataFilter = { ...strings, options: { fixed: [{ value: "paused", label: "Paused" }] } };
    expect(filterOptions(fixed, "e", undefined).map((option) => option.label)).toEqual(["All", "Paused"]);
  });

  it("leaves out values too long to name in a rule", () => {
    const strings: DataFilter = { name: "category", label: "Categories", value: "category", options: { action: "categories" }, unset: false };
    expect(filterOptions(strings, "e", ["x".repeat(81), "ok"]).map((option) => option.label)).toEqual(["All", "ok"]);
  });
});

describe("rule names", () => {
  it("say which service entry and filter they belong to", () => {
    expect(sectionOf(valueScope("e1", "tag", 5))).toBe("e1:tag");
    expect(sectionOf(valueScope("e1", "tag", "a:b"))).toBe("e1:tag");
    expect(sectionOf(unsetScope("e1", "category"))).toBe("e1:category");
    expect(sectionOf(allScope("e1", "category"))).toBe("e1:category");
    expect(sectionOf("e1:untagged")).toBeUndefined();
    expect(sectionOf("nonsense")).toBeUndefined();
  });
});

describe("the manifest's checks for data filters", () => {
  const manifest = (actions: unknown[]): unknown => ({
    ...calendarManifest(),
    // Only Sonarr: the calendar's other services would have no action left to test them with.
    services: { sonarr: (calendarManifest()["services"] as Record<string, unknown>)["sonarr"] },
    settings: [], ui: { entry: "index.html" },
    actions,
  });
  const messages = (value: unknown): string => widgetManifestSchema.safeParse(value).error?.issues.map((issue) => issue.message).join(" ") ?? "";
  const sessions = (fields: string[], filters: unknown[] = [plex]): unknown => ({ name: "sessions", service: "sonarr", method: "GET", path: "/status/sessions", fields, filters });
  const libraries = (fields: string[]): unknown => ({ name: "libraries", service: "sonarr", method: "GET", path: "/library/sections", fields });

  it("wants the full paths in the fields", () => {
    expect(messages(manifest([sessions(["MediaContainer.Metadata.title", "MediaContainer.Metadata.librarySectionID"]), libraries(["MediaContainer.Directory.key", "MediaContainer.Directory.title"])]))).toBe("");
    const missing = messages(manifest([sessions(["MediaContainer.Metadata.title", "librarySectionID"]), libraries(["key", "title"])]));
    expect(missing).toContain("MediaContainer.Metadata.librarySectionID");
    expect(missing).toContain("MediaContainer.Directory.key");
  });

  it("accepts a map's values (items.*.value)", () => {
    const filter = { name: "category", label: "Categories", items: "torrents", value: "category", options: { fromItems: true } };
    expect(messages(manifest([sessions(["torrents.*.category"], [filter])]))).toBe("");
  });

  it("refuses duplicate names, filters on different items, and a shared name with different choices", () => {
    const one = { name: "category", label: "Categories", items: "a", value: "c", options: { fixed: [{ value: "x", label: "X" }] } };
    expect(messages(manifest([sessions(["a.c", "b.c"], [one, one])]))).toContain("same name");
    expect(messages(manifest([sessions(["a.c", "b.c"], [one, { ...one, name: "other", items: "b" }])]))).toContain("same items");
    const other = { name: "queue", service: "sonarr", method: "GET", path: "/queue", fields: ["a.c"], filters: [{ ...one, options: { fixed: [{ value: "y", label: "Y" }] } }] };
    expect(messages(manifest([sessions(["a.c"], [one]), other]))).toContain("must be the same");
  });

  it("refuses choices from the action's own items when it needs an id", () => {
    const filter = { name: "category", label: "Categories", value: "category", options: { fromItems: true } };
    const action = { name: "one", service: "sonarr", method: "GET", path: "/item/{id}", pathParams: { id: { type: "id" } }, fields: ["category"], filters: [filter] };
    expect(messages(manifest([action, libraries(["x"])]))).toContain("needs no values");
  });
});
