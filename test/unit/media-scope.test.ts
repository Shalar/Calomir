/**
 * Purpose: Unit tests for item scope on images and media: the manifest's checks, and finding every id in an answer.
 * Dependencies: vitest, ../../src/widgets/host (media-scope, widget-manifest), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { valuesAtPath } from "../../src/widgets/host/media-scope.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { writerManifest } from "../support/widget-packages.js";

const art = { name: "art", service: "sonarr", method: "GET", path: "/art/{id}", pathParams: { id: { type: "id" } }, fields: [], format: "image", scope: { action: "tags", id: "id" } };

function issues(actions: unknown[]): string {
  const writer = writerManifest() as { actions: unknown[] };
  const parsed = widgetManifestSchema.safeParse({ ...writer, actions: [...writer.actions, ...actions] });
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

describe("item scope", () => {
  it("takes its items from a read of the same service that needs no values, at a field it keeps", () => {
    expect(issues([art])).toBe("");
    expect(issues([{ ...art, scope: { action: "refresh", id: "id" } }])).toContain("must be a read");
    expect(issues([{ ...art, scope: { action: "nothing", id: "id" } }])).toContain("must be a read");
    expect(issues([{ ...art, scope: { action: "tags", id: "other" } }])).toContain("keep in its fields");
    expect(issues([{ ...art, scope: { action: "tags", id: ["id", "label"] } }])).toBe("");
    expect(issues([{ ...art, scope: { action: "tags", id: ["id", "other"] } }])).toContain("\"other\"");
    expect(issues([{ ...art, format: "json" }])).toContain("only images and media");
    expect(issues([{ ...art, path: "/art", pathParams: {}, query: { id: { type: "id" } } }])).toContain("no value that names the item");
    expect(issues([{ ...art, path: "/art", pathParams: {}, query: { id: { type: "id" } }, scope: { action: "tags", id: "id", value: "id" } }])).toBe("");
  });

  it("finds every id in an answer, through lists and maps", () => {
    expect(valuesAtPath({ MediaContainer: { Metadata: [{ ratingKey: "1" }, { ratingKey: 2 }, { other: 3 }] } }, "MediaContainer.Metadata.ratingKey")).toEqual(["1", 2]);
    expect(valuesAtPath({ result: { torrents: { a: { id: "x" }, b: { id: "y" } } } }, "result.torrents.*.id")).toEqual(["x", "y"]);
    expect(valuesAtPath([{ id: { nested: 1 } }], "id")).toEqual([]);
    expect(valuesAtPath({ "a.b": [{ c: 7 }] }, "a\\.b.c")).toEqual([7]);
  });
});
