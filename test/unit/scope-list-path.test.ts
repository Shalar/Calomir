/**
 * Purpose: Unit tests for data filters on answers that aren't plain lists (#29): the list at listPath, single tag
 *          values, and the manifest checks for both.
 * Dependencies: vitest, ../../src/widgets/host (scope-filter, widget-manifest), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { applyScopeFilter, tagScope, untaggedScope } from "../../src/widgets/host/scope-filter.js";
import { widgetManifestSchema, type ScopeFilter } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

const plex: ScopeFilter = { kind: "tags", listPath: "MediaContainer.Metadata", itemTagsPath: "librarySectionID", tagSource: { action: "libraries", listPath: "MediaContainer.Directory", idField: "key", labelField: "title" }, untagged: true };
const answer = { MediaContainer: { size: 3, Metadata: [{ title: "Movie", librarySectionID: "1" }, { title: "Cartoon", librarySectionID: "2" }, { title: "Clip", librarySectionID: null }] } };

describe("filters on a list inside the answer", () => {
  it("keeps the answer's shape and filters only the list, by single tag values", () => {
    expect(applyScopeFilter(plex, answer, "e", new Set([tagScope("e", "2")]))).toEqual({ MediaContainer: { size: 3, Metadata: [{ title: "Cartoon", librarySectionID: "2" }] } });
    expect(applyScopeFilter(plex, answer, "e", new Set([untaggedScope("e")]))).toEqual({ MediaContainer: { size: 3, Metadata: [{ title: "Clip", librarySectionID: null }] } });
    expect(answer.MediaContainer.Metadata).toHaveLength(3);
  });

  it("fails closed: no list, or tags it can't read, show nothing", () => {
    expect(applyScopeFilter(plex, { MediaContainer: {} }, "e", new Set([tagScope("e", "1")]))).toEqual({ MediaContainer: { Metadata: [] } });
    expect(applyScopeFilter(plex, { MediaContainer: { Metadata: [{ title: "Odd", librarySectionID: { id: 1 } }, { title: "Bare" }] } }, "e", new Set([tagScope("e", "1"), untaggedScope("e")]))).toEqual({ MediaContainer: { Metadata: [] } });
    expect(applyScopeFilter(plex, "not an object", "e", new Set())).toEqual({ MediaContainer: { Metadata: [] } });
  });

  it("still filters a plain list of tag lists as before", () => {
    const plain: ScopeFilter = { kind: "tags", itemTagsPath: "tags", tagSource: { action: "tags", idField: "id", labelField: "label" }, untagged: false };
    expect(applyScopeFilter(plain, [{ tags: [1] }, { tags: [2] }, { tags: 2 }], "e", new Set([tagScope("e", 2)]))).toEqual([{ tags: [2] }, { tags: 2 }]);
  });
});

describe("the manifest's checks for list paths", () => {
  const manifest = (fields: string[], sourceFields: string[]): unknown => ({
    ...calendarManifest(),
    // Only Sonarr: the calendar's other services would have no action left to test them with.
    services: { sonarr: (calendarManifest()["services"] as Record<string, unknown>)["sonarr"] },
    settings: [],
    actions: [
      { name: "sessions", service: "sonarr", method: "GET", path: "/status/sessions", fields, scope: plex },
      { name: "libraries", service: "sonarr", method: "GET", path: "/library/sections", fields: sourceFields },
    ],
  });

  it("wants the full paths in the fields", () => {
    expect(widgetManifestSchema.safeParse(manifest(["MediaContainer.Metadata.title", "MediaContainer.Metadata.librarySectionID"], ["MediaContainer.Directory.key", "MediaContainer.Directory.title"])).success).toBe(true);
    const missing = widgetManifestSchema.safeParse(manifest(["MediaContainer.Metadata.title", "librarySectionID"], ["key", "title"]));
    expect(missing.error?.issues.map((issue) => issue.message).join(" ")).toContain("MediaContainer.Metadata.librarySectionID");
    expect(missing.error?.issues.map((issue) => issue.message).join(" ")).toContain("MediaContainer.Directory.key");
  });
});
