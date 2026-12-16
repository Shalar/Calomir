/**
 * Purpose: Unit tests for the host side of the widget protocol.
 * Responsibilities: Malformed or oversized widget messages are dropped; the theme variables sent to widgets cover
 *                   every CSS token in the theme contract.
 * Dependencies: vitest, frontend/src/widgets/widget-bridge, src/themes/theme-contract.ts (read as text)
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseWidgetMessage, THEME_VARIABLES } from "../../frontend/src/widgets/widget-bridge.js";

const P = "calomir-widget/2";

describe("widget bridge", () => {
  it("accepts well-formed messages", () => {
    expect(parseWidgetMessage({ protocol: P, type: "ready" })).toEqual({ protocol: P, type: "ready" });
    expect(parseWidgetMessage({ protocol: P, type: "resize", height: 300 })).toEqual({ protocol: P, type: "resize", height: 300 });
    expect(parseWidgetMessage({ protocol: P, type: "call", requestId: "r1", action: "episodes", service: "s", query: { a: 1 } }))
      .toEqual({ protocol: P, type: "call", requestId: "r1", action: "episodes", service: "s", query: { a: 1 } });
  });

  it("drops anything else", () => {
    for (const bad of [
      null, "ready", { type: "ready" }, { protocol: "other", type: "ready" }, { protocol: P, type: "init" },
      { protocol: P, type: "resize", height: "tall" }, { protocol: P, type: "resize", height: Number.POSITIVE_INFINITY },
      { protocol: P, type: "call", requestId: "", action: "a", service: "s" },
      { protocol: P, type: "call", requestId: "x".repeat(65), action: "a", service: "s" },
      { protocol: P, type: "call", requestId: "r", action: "../admin", service: "s" },
      { protocol: P, type: "call", requestId: "r", action: "a", service: "s", query: [1] },
    ]) {
      expect(parseWidgetMessage(bad)).toBeUndefined();
    }
  });

  it("sends widgets every themed CSS variable", () => {
    const contract = readFileSync("src/themes/theme-contract.ts", "utf8");
    const tokens = [...contract.matchAll(/"((?:color|shadow|radius)\.[a-z-]+)": token\./g)].map((match) => `--${(match[1] ?? "").replace(".", "-")}`);
    expect(tokens.length).toBeGreaterThan(20);
    expect([...THEME_VARIABLES].sort()).toEqual(tokens.sort());
  });

  it("accepts watching a live stream only with a stream name, a service and (to start) a request id", () => {
    const message = (fields: Record<string, unknown>): unknown => parseWidgetMessage({ protocol: "calomir-widget/2", ...fields });
    expect(message({ type: "live", requestId: "r1", stream: "printer", service: "abc" })).toEqual({ protocol: "calomir-widget/2", type: "live", requestId: "r1", stream: "printer", service: "abc" });
    expect(message({ type: "liveStop", stream: "printer", service: "abc" })).toEqual({ protocol: "calomir-widget/2", type: "liveStop", stream: "printer", service: "abc" });
    for (const bad of [{ type: "live", stream: "printer", service: "abc" }, { type: "live", requestId: "r1", stream: "../x", service: "abc" }, { type: "live", requestId: "r1", stream: "printer", service: "" },
      { type: "liveStop", stream: "printer", service: "x".repeat(65) }, { type: "live", requestId: "r".repeat(65), stream: "printer", service: "abc" }]) {
      expect(message(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it("accepts a media fetch only for Calomir's own media addresses, a plain range, and bytes or text", () => {
    const message = (fields: Record<string, unknown>): unknown => parseWidgetMessage({ protocol: "calomir-widget/2", type: "mediaFetch", requestId: "r1", as: "bytes", ...fields });
    expect(message({ address: "/api/widget-media/v1.a.b.c/part.hash", range: "bytes=0-99" })).toEqual({ protocol: "calomir-widget/2", type: "mediaFetch", requestId: "r1", address: "/api/widget-media/v1.a.b.c/part.hash", as: "bytes", range: "bytes=0-99" });
    expect(message({ address: "/api/widget-media/v1.a.b.c", as: "text" })).toMatchObject({ as: "text" });
    for (const bad of [{ address: "https://evil.example/api/widget-media/x" }, { address: "/api/admin/secrets" }, { address: "/api/widget-media/../admin" }, { address: "/api/widget-media/a/b/c" },
      { address: "/api/widget-media/x", range: "bytes=0-1,5-9" }, { address: "/api/widget-media/x", as: "json" }, { address: "//evil.example/api/widget-media/x" }]) {
      expect(message(bad), JSON.stringify(bad)).toBeUndefined();
    }
  });

  it("accepts openLink only for http(s) links of a sane length", () => {
    const message = (url: unknown): unknown => parseWidgetMessage({ protocol: "calomir-widget/2", type: "openLink", url });
    expect(message("https://www.imdb.com/title/tt0111161/")).toEqual({ protocol: "calomir-widget/2", type: "openLink", url: "https://www.imdb.com/title/tt0111161/" });
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil.example", "file:///etc/passwd", 42, `https://x/${"a".repeat(2000)}`]) {
      expect(message(bad), String(bad).slice(0, 40)).toBeUndefined();
    }
  });

  it("accepts storage operations only with a valid key and a JSON value", () => {
    const message = (operation: Record<string, unknown>): unknown => parseWidgetMessage({ protocol: "calomir-widget/2", type: "storage", requestId: "s1", ...operation });
    expect(message({ op: "keys" })).toEqual({ protocol: "calomir-widget/2", type: "storage", requestId: "s1", op: "keys" });
    expect(message({ op: "get", key: "last.view" })).toMatchObject({ op: "get", key: "last.view" });
    expect(message({ op: "set", key: "notes", value: { a: [1, null] } })).toMatchObject({ op: "set", value: { a: [1, null] } });
    const cyclic: Record<string, unknown> = {};
    cyclic["self"] = cyclic;
    for (const bad of [{ op: "get", key: "../x" }, { op: "get", key: "" }, { op: "set", key: "a", value: undefined }, { op: "set", key: "a", value: cyclic }, { op: "drop" }, { op: "remove" }]) {
      expect(message(bad), JSON.stringify(bad.op)).toBeUndefined();
    }
  });

  it("passes the shared scope on, and treats anything else as the viewer's own storage", () => {
    const message = (operation: Record<string, unknown>): unknown => parseWidgetMessage({ protocol: "calomir-widget/2", type: "storage", requestId: "s1", ...operation });
    expect(message({ op: "keys", scope: "shared" })).toEqual({ protocol: "calomir-widget/2", type: "storage", requestId: "s1", op: "keys", scope: "shared" });
    expect(message({ op: "set", key: "list", value: [1], scope: "shared" })).toMatchObject({ op: "set", key: "list", scope: "shared" });
    expect(message({ op: "get", key: "list", scope: "everyone" })).toEqual({ protocol: "calomir-widget/2", type: "storage", requestId: "s1", op: "get", key: "list" });
  });
});
