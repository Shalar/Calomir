/**
 * Purpose: Unit tests for the values a widget passes to an action: each type's checks, the path (ids, names, relative
 *          paths, fixed paths), queries and bodies (keys, names, JSON objects), and when an action may call itself a
 *          read.
 * Dependencies: vitest, ../../src/widgets/host (call-params, widget-manifest), ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { buildBody, buildPath, buildQuery, buildXml } from "../../src/widgets/host/call-params.js";
import { widgetManifestSchema, type WidgetAction } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

function withActions(actions: unknown[]): Record<string, unknown> {
  const sonarr = (calendarManifest()["services"] as Record<string, Record<string, unknown>>)["sonarr"];
  return { ...calendarManifest(), services: { sonarr: { ...sonarr, testPath: "/system/status" } }, settings: [], ui: { entry: "index.html" }, actions };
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

const get = { name: "get", service: "sonarr", method: "GET", path: "/items", fields: [] as string[] };
const post = { ...get, name: "post", method: "POST", access: "write" };
/** Values that must never reach a path: they'd leave their segment, or a server could read them as ".." or "/". */
const unsafe = ["", ".", "..", "a\\b", "%2e%2e", "%2F", "a%b", "..;", "a;b", "a\nb", "a\u0000b", "a b", "．．", "a＼b", "％"];

describe("path values", () => {
  const item = action({ ...get, path: "/items/{itemId}/art", pathParams: { itemId: { type: "id" } } });
  const name = action({ ...get, path: "/files/{name}/x", pathParams: { name: { type: "name" } } });
  const file = action({ ...get, path: "/files/gcodes/{file}", pathParams: { file: { type: "path" } } });

  it("take an id as it is", () => {
    expect(buildPath(item, { itemId: "a1B_2-c" })).toBe("/items/a1B_2-c/art");
    expect(buildPath(item, { itemId: 42 })).toBe("/items/42/art");
    for (const bad of ["../system", "a/b", "a.b", "a b", "x?y=1", -1, 1.5, true, null, "a".repeat(65)]) {
      expect(() => buildPath(item, { itemId: bad }), String(bad)).toThrow();
    }
  });

  it("take any printable name as one segment, encoded so it stays there", () => {
    expect(buildPath(name, { name: "Benchy 0.2mm_PLA_Generic Klipper Printer_1h43m-300x300.png" })).toBe("/files/Benchy%200.2mm_PLA_Generic%20Klipper%20Printer_1h43m-300x300.png/x");
    expect(buildPath(name, { name: "Grüße & (copy) #2?x=1" })).toBe("/files/Gr%C3%BC%C3%9Fe%20%26%20(copy)%20%232%3Fx%3D1/x");
    expect(buildPath(name, { name: ".thumbs" })).toBe("/files/.thumbs/x");
    for (const bad of [...unsafe, "a/b", "／", 7.5, null, "x".repeat(201)]) {
      expect(() => buildPath(name, { name: bad }), String(bad)).toThrow();
    }
  });

  it("take a relative path, each segment checked and encoded, never climbing out", () => {
    expect(buildPath(file, { file: "parts/.thumbs/Benchy 0.2mm-300x300.png" })).toBe("/files/gcodes/parts/.thumbs/Benchy%200.2mm-300x300.png");
    for (const bad of [...unsafe, "/a", "a/", "a//b", "a/../../etc", "./a", "a/./b", "a/%2e%2e/b", "a/．．/b", "x".repeat(501)]) {
      expect(() => buildPath(file, { file: bad }), bad).toThrow();
    }
  });

  it("are all required, never undeclared or inherited, and checked again once filled in", () => {
    expect(() => buildPath(item, {})).toThrow("is needed");
    expect(() => buildPath(item, { itemId: "a", other: "b" })).toThrow("isn't a path parameter");
    expect(() => buildPath(item, { itemId: "a", constructor: "b" })).toThrow("isn't a path parameter");
    const pair = action({ ...get, path: "/x/{a}{b}.json", pathParams: { a: { type: "name" }, b: { type: "id" } } });
    expect(buildPath(pair, { a: "my file", b: "7" })).toBe("/x/my%20file7.json");
  });

  it("are declared where the path uses them; a relative path stands alone between slashes", () => {
    expect(issues(withActions([{ ...get, path: "/items/{itemId}" }]))).toContain("isn't in its pathParams");
    expect(issues(withActions([{ ...get, pathParams: { itemId: { type: "id" } } }]))).toContain("doesn't use");
    expect(issues(withActions([{ ...get, path: "/{a}/{a}", pathParams: { a: { type: "id" } } }]))).toContain("twice");
    expect(issues(withActions([{ ...get, path: "/x{a}", pathParams: { a: { type: "id" } } }]))).toBe("");
    expect(issues(withActions([{ ...get, path: "/x{a}", pathParams: { a: { type: "path" } } }]))).toContain("stand alone");
    expect(issues(withActions([{ ...get, path: "/{a}", pathParams: { a: { type: "file" } } }]))).not.toBe("");
  });
});

describe("fixed paths", () => {
  it("take any path a service spells, but never one that climbs out", () => {
    for (const good of ["/v1/items:batchGet", "/api/@me/files~1", "/a/b%20c/(x),y;z=1", "/..a/a../...", ""]) {
      expect(issues(withActions([{ ...get, path: good }])), good).toBe("");
    }
    for (const bad of ["/a/../b", "/a/./b", "/a/%2e%2E/b", "/a/%2E", "/a/%2Fetc", "/a/%5C", "/a/%00", "/a/%zz", "/a b", "/a?b", "/a#b", "/a\\b", "a/b"]) {
      expect(issues(withActions([{ ...get, path: bad }])), bad).not.toBe("");
    }
  });
});

describe("queries and bodies", () => {
  it("check each value against its type", () => {
    const heat = action({ ...post, body: { target: { type: "number", min: 0, max: 300 }, at: { type: "datetime" }, mode: { type: "enum", values: ["a"] } } });
    expect(buildBody(heat, { target: 215.5, at: "2030-01-01T00:00:00Z", mode: "a" })).toEqual({ target: 215.5, at: "2030-01-01T00:00:00Z", mode: "a" });
    for (const bad of [{ target: 301 }, { target: Number.NaN }, { target: "215" }, { at: "tomorrow" }, { mode: "b" }, { other: 1 }, { toString: 1 }]) {
      expect(() => buildBody(heat, bad), JSON.stringify(bad)).toThrow();
    }
  });

  it("join lists for queries and forms, and keep them lists in JSON", () => {
    const many = action({ ...get, query: { ids: { type: "ids", join: "|" }, tags: { type: "names" } } });
    expect(buildQuery(many, { ids: ["a", 2], tags: ["x y", "z"] }).toString()).toBe("ids=a%7C2&tags=x+y%2Cz");
    expect(buildBody(action({ ...post, body: { tags: { type: "names" } } }), { tags: ["x y", "z"] })).toEqual({ tags: ["x y", "z"] });
    expect(() => buildQuery(many, { tags: ["a", "a"] })).toThrow("wrong type");
  });

  it("turn keys into parameters of their own, or a JSON object, never standing in for a declared one", () => {
    const sensors = action({ ...get, query: { objects: { type: "keys", each: "temperature,target" }, webhooks: { type: "fixed", value: "state" } } });
    expect(buildQuery(sensors, { objects: ["extruder", "temperature_sensor chamber"] }).toString())
      .toBe("extruder=temperature%2Ctarget&temperature_sensor+chamber=temperature%2Ctarget&webhooks=state");
    expect(() => buildQuery(sensors, { objects: ["webhooks"] })).toThrow("already");
    expect(() => buildQuery(sensors, { objects: ["__proto__"] })).toThrow("wrong type");
    const rpc = action({ ...post, body: { params: { type: "json", value: { objects: "{objects}" } } }, inputs: { objects: { type: "keys", each: ["temperature"] } } });
    expect(buildBody(rpc, { objects: ["extruder"] })).toEqual({ params: { objects: { extruder: ["temperature"] } } });
    expect(issues(withActions([{ ...get, query: { o: { type: "keys", each: ["x"] } } }]))).toContain("must be text");
  });

  it("take a JSON object only as plain JSON, small and shallow enough, and only in JSON bodies", () => {
    const build = action({ ...post, body: { objects: { type: "object", maxLength: 200 } } });
    expect(buildBody(build, { objects: { a: [1, { b: null }] } })).toEqual({ objects: { a: [1, { b: null }] } });
    let deep: Record<string, unknown> = {};
    for (let level = 0; level < 25; level += 1) {
      deep = { d: deep };
    }
    for (const bad of [[1], "x", null, { a: Number.NaN }, { "a\nb": 1 }, { a: "x".repeat(300) }, deep, new Date(0)]) {
      expect(() => buildBody(build, { objects: bad }), JSON.stringify(bad)).toThrow("wrong type");
    }
    expect(issues(withActions([{ ...get, query: { o: { type: "object" } } }]))).toContain("JSON body");
    expect(issues(withActions([{ ...post, bodyFormat: "form", body: { o: { type: "object" } } }]))).toContain("form");
    expect(issues(withActions([{ ...post, xml: { template: "<a>{o}</a>" }, inputs: { o: { type: "object" } } }]))).toContain("XML");
  });

  it("fill an XML body with its inputs, escaped", () => {
    const xml = action({ ...post, xml: { template: "<q>{term}</q>" }, inputs: { term: { type: "text" } } });
    expect(buildXml(xml, { term: "<b>&" })?.text).toBe("<q>&lt;b&gt;&amp;</q>");
  });
});

describe("what a read may be", () => {
  it("is a GET, a WebDAV query, or a POST whose body the widget only picks within bounds", () => {
    expect(issues(withActions([{ ...get, query: { q: { type: "text" }, o: { type: "keys" } } }]))).toBe("");
    expect(issues(withActions([{ ...post, access: "read", body: { method: { type: "fixed", value: "x" }, ids: { type: "ids" }, n: { type: "number", min: 0, max: 1 } } }]))).toBe("");
    for (const open of [{ type: "text" }, { type: "names" }, { type: "keys" }, { type: "object" }]) {
      expect(issues(withActions([{ ...post, access: "read", body: { v: open } }])), open.type).toContain("make it a write");
      expect(issues(withActions([{ ...post, body: { v: open } }])), open.type).toBe("");
    }
    expect(issues(withActions([{ ...post, access: "read", body: { p: { type: "json", value: ["{v}"] } }, inputs: { v: { type: "text" } } }]))).toContain("make it a write");
    expect(issues(withActions([{ ...get, method: "PUT" }]))).toContain("is a read");
  });
});
