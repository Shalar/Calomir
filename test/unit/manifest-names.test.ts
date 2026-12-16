/**
 * Purpose: Unit tests for how a widget manifest may spell a service's own names: field paths with any keys,
 *          parameter names as the service spells them, header names (reserved ones refused, "_" read as "-"), and
 *          fixed paths for actions, tests and sign-ins.
 * Dependencies: vitest, ../../src/widgets/host (widget-manifest, call-params, field-projection, data-filters,
 *               manifest-names), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { buildQuery } from "../../src/widgets/host/call-params.js";
import { valueAt } from "../../src/widgets/host/data-filters.js";
import { projectFields } from "../../src/widgets/host/field-projection.js";
import { fieldSegments, isReservedHeader } from "../../src/widgets/host/manifest-names.js";
import { widgetManifestSchema, type WidgetAction } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

function withActions(actions: unknown[], service: Record<string, unknown> = {}): Record<string, unknown> {
  const sonarr = (calendarManifest()["services"] as Record<string, Record<string, unknown>>)["sonarr"];
  return { ...calendarManifest(), services: { sonarr: { ...sonarr, testPath: "/system/status", ...service } }, settings: [], ui: { entry: "index.html" }, actions };
}

function issues(manifest: unknown): string {
  const parsed = widgetManifestSchema.safeParse(manifest);
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

function action(raw: Record<string, unknown>): WidgetAction {
  const found = widgetManifestSchema.parse(withActions([raw])).actions[0];
  if (found === undefined) {
    throw new Error("no action");
  }
  return found;
}

const status = { name: "status", service: "sonarr", method: "GET", path: "/printer/objects/query", fields: [] as string[] };

describe("field paths", () => {
  it("name any key a service uses, but not empty ones or control characters", () => {
    const fields = ["result.status.temperature_sensor chamber.temperature", "@odata.count", "$type", "0.name", "gcode_macro CANCEL_PRINT.x", "Ünïcode.ключ", "items.*.name"];
    expect(issues(withActions([{ ...status, fields }]))).toBe("");
    for (const bad of ["a..b", ".a", "a.", "a.\nb", ""]) {
      expect(issues(withActions([{ ...status, fields: [bad] }])), JSON.stringify(bad)).not.toBe("");
    }
  });

  it("project and filter by such keys, and treat __proto__ as just a key", () => {
    const answer = JSON.parse('{"result":{"status":{"temperature_sensor chamber":{"temperature":31.5,"secret":1},"__proto__":{"x":2}}}}') as unknown;
    const kept = projectFields(answer, ["result.status.temperature_sensor chamber.temperature", "result.status.__proto__.x"]);
    expect(JSON.stringify(kept)).toBe('{"result":{"status":{"temperature_sensor chamber":{"temperature":31.5},"__proto__":{"x":2}}}}');
    expect(valueAt(kept, "result.status.temperature_sensor chamber.temperature")).toBe(31.5);
    expect(({} as Record<string, unknown>)["x"]).toBeUndefined();
  });

  it("are only special at a lone \"*\" outside kept fields", () => {
    const filtered = { ...status, fields: ["items.tag"], filters: [{ name: "tag", label: "Tags", items: "items", value: "tag", options: { fromItems: true } }] };
    expect(issues(withActions([filtered]))).toBe("");
    expect(issues(withActions([{ ...filtered, filters: [{ ...filtered.filters[0], items: "*" }] }]))).toContain("*");
  });
});

describe("parameter names", () => {
  it("take whatever the service spells, sent encoded", () => {
    const spelled = action({ ...status, query: { "filter[status]": { type: "text" }, "temperature_sensor chamber": { type: "fixed", value: "temperature" }, "a&b=c": { type: "fixed", value: "x y" } } });
    expect(buildQuery(spelled, { "filter[status]": "on & off" }).toString()).toBe("filter%5Bstatus%5D=on+%26+off&temperature_sensor+chamber=temperature&a%26b%3Dc=x+y");
  });

  it("refuse undeclared names, inherited ones included", () => {
    const one = action({ ...status, query: { q: { type: "text" } } });
    expect(() => buildQuery(one, { constructor: "x" })).toThrow("isn't a parameter");
    expect(() => buildQuery(one, { toString: "x" })).toThrow("isn't a parameter");
    expect(issues(withActions([{ ...status, query: { "a\nb": { type: "text" } } }]))).not.toBe("");
    // A "__proto__" key in manifest.json is dropped while parsing, so it never becomes a parameter.
    expect(action({ ...status, access: "write", method: "POST", body: JSON.parse('{"__proto__":{"type":"text"},"a":{"type":"text"}}') as unknown }).body).toEqual({ a: { type: "text", maxLength: 200 } });
  });
});

describe("header names", () => {
  it("take any HTTP token, but never a reserved header, however it's spelled", () => {
    expect(issues(withActions([{ ...status, headers: { "X-Custom_Thing": "1", "trakt-api-version": "2", "X-Plex-Client-Identifier": "calomir" } }]))).toBe("");
    for (const name of ["Authorization", "X_Forwarded_For", "x-forwarded-host", "Proxy_Authorization", "X-HTTP-Method-Override", "Cookie", "X_Real_IP"]) {
      expect(isReservedHeader(name), name).toBe(true);
      expect(issues(withActions([{ ...status, headers: { [name]: "1" } }])), name).toContain("can't be set");
    }
    expect(issues(withActions([{ ...status, headers: { "Bad Name": "1" } }]))).not.toBe("");
  });

  it("refuse a header that carries the service's credential, \"_\" or \"-\"", () => {
    expect(issues(withActions([{ ...status, headers: { "X_Api_Key": "1" } }]))).toContain("can't be set");
    expect(issues(withActions([{ ...status, headers: { "X_Token": "1" } }], { secret: { type: "key", header: "X-Token" } }))).toContain("credential");
  });
});

describe("test and sign-in paths", () => {
  it("take a service's spelling, never a climb out or a placeholder", () => {
    expect(issues(withActions([], { testPath: "/v1/me:get" }))).toBe("");
    expect(issues(withActions([], { testPath: "/a/../b" }))).not.toBe("");
    expect(issues(withActions([], { testPath: "/a/{x}" }))).not.toBe("");
  });
});

describe("keys with a dot in them", () => {
  it("are named with \\. and walked as one key, in projection, filters and people views alike", () => {
    expect(fieldSegments("labels.app\\.kubernetes\\.io/name")).toEqual(["labels", "app.kubernetes.io/name"]);
    expect(fieldSegments("a\\\\.b")).toEqual(["a\\", "b"]);
    expect(issues(withActions([{ ...status, fields: ["labels.app\\.kubernetes\\.io/name", "a\\\\.b"] }]))).toBe("");
    expect(issues(withActions([{ ...status, fields: ["a\\b"] }]))).not.toBe("");
    const answer = { items: [{ labels: { "app.kubernetes.io/name": "calomir", app: { kubernetes: { io: "no" } } } }] };
    expect(projectFields(answer, ["items.labels.app\\.kubernetes\\.io/name"])).toEqual({ items: [{ labels: { "app.kubernetes.io/name": "calomir" } }] });
    expect(valueAt({ "a.b": { c: 1 } }, "a\\.b.c")).toBe(1);
  });
});
