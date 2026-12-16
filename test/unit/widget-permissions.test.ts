/**
 * Purpose: Unit tests for what Calomir works out a widget may do: each call's permission for the review, and which
 *          changes between versions ask for something new (and so need approving again).
 * Dependencies: vitest, ../../src/widgets/host (widget-manifest, widget-permissions), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { widgetManifestSchema, type WidgetManifest } from "../../src/widgets/host/widget-manifest.js";
import { callPermissions, newPermissions } from "../../src/widgets/host/widget-permissions.js";
import { writerManifest } from "../support/widget-packages.js";

type Raw = Record<string, unknown> & { actions: Record<string, unknown>[] };

const raw = (): Raw => writerManifest() as Raw;
const parse = (manifest: Raw): WidgetManifest => widgetManifestSchema.parse(manifest);
const withAction = (manifest: Raw, name: string, change: Record<string, unknown>): Raw =>
  ({ ...manifest, actions: manifest.actions.map((action) => (action["name"] === name ? { ...action, ...change } : action)) });

describe("call permissions", () => {
  it("say what the widget chooses in each call, and how far it reaches", () => {
    const manifest = parse({
      ...raw(),
      actions: [
        ...raw().actions,
        { name: "file", service: "sonarr", method: "GET", path: "/files/gcodes/{file}", pathParams: { file: { type: "path" } }, fields: [], format: "image" },
        { name: "search", service: "sonarr", method: "GET", path: "/api/v3/series/lookup", query: { term: { type: "text" }, cmd: { type: "fixed", value: "x" } }, fields: ["title"] },
      ],
    });
    const calls = callPermissions(manifest);
    expect(calls.find((call) => call.action === "refresh")).toMatchObject({ access: "write", service: "Sonarr", chosen: [{ name: "name", where: "body", type: "enum", open: false, choices: ["RefreshSeries"] }] });
    expect(calls.find((call) => call.action === "file")).toMatchObject({ format: "image", chosen: [{ name: "file", where: "path", type: "path", open: true, below: "/files/gcodes/" }] });
    expect(calls.find((call) => call.action === "search")).toMatchObject({ access: "read", sends: "cmd=x", keeps: ["title"], chosen: [{ name: "term", where: "query", type: "text", open: true }] });
  });
});

describe("new permissions", () => {
  const approved = parse(raw());

  it("are none when only the wording, the cache or the fields kept shrink", () => {
    const reworded = { ...raw(), version: "1.0.1", title: "Writer 2", description: "Another.", services: { sonarr: { label: "My Sonarr", secret: { type: "key", header: "X-Api-Key", label: "Key", help: "Find it" }, url: "base" } } };
    expect(newPermissions(approved, parse(reworded))).toEqual([]);
    expect(newPermissions(approved, parse(withAction(raw(), "tags", { cacheSeconds: 60, fields: ["id"] })))).toEqual([]);
    expect(newPermissions(approved, parse({ ...raw(), actions: raw().actions.filter((action) => action["name"] === "tags") }))).toEqual([]);
  });

  it("are anything that reaches further: a call, a kept field, a value, a service, a link or storage", () => {
    const more: Raw[] = [
      withAction(raw(), "tags", { fields: ["id", "label", "name"] }),
      withAction(raw(), "tags", { path: "/api/v3/tags" }),
      withAction(raw(), "tags", { query: { all: { type: "boolean" } } }),
      withAction(raw(), "refresh", { body: { name: { type: "enum", values: ["RefreshSeries", "DeleteSeries"] } } }),
      { ...raw(), actions: [...raw().actions, { name: "other", service: "sonarr", method: "GET", path: "/api/v3/system/status", fields: ["version"] }] },
      { ...raw(), services: { sonarr: { label: "Sonarr", secret: { type: "key", header: "Authorization" }, url: "base" } } },
      { ...raw(), links: ["https://www.imdb.com/title/"] },
      { ...raw(), storage: { perUser: 4096, purpose: "x" } },
    ];
    for (const manifest of more) {
      expect(newPermissions(approved, parse(manifest)), JSON.stringify(manifest).slice(0, 200)).not.toEqual([]);
    }
  });
});
