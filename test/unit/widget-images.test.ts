/**
 * Purpose: Unit tests for widget images: the manifest rules for image and status actions, checking an image by its
 *          bytes (SVG only when asked for, and only without active content), and the response cache's memory budget.
 * Dependencies: vitest, ../../src/widgets/host (widget-manifest, widget-images, response-cache),
 *               ../support/widget-packages
 */
import { describe, expect, it } from "vitest";
import { ResponseCache } from "../../src/widgets/host/response-cache.js";
import { checkWidgetImage, DEFAULT_IMAGE_TYPES } from "../../src/widgets/host/widget-images.js";
import { widgetManifestSchema } from "../../src/widgets/host/widget-manifest.js";
import { calendarManifest } from "../support/widget-packages.js";

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const svg = (body: string): Uint8Array => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`);

function withActions(actions: unknown[]): Record<string, unknown> {
  // Only Sonarr (given a testPath): the calendar's other services would have no action left to test them with.
  const sonarr = (calendarManifest()["services"] as Record<string, Record<string, unknown>>)["sonarr"];
  return { ...calendarManifest(), services: { sonarr: { ...sonarr, testPath: "/system/status" } }, settings: [], ui: { entry: "index.html" }, actions };
}

function issues(manifest: unknown): string {
  const parsed = widgetManifestSchema.safeParse(manifest);
  return parsed.success ? "" : parsed.error.issues.map((issue) => issue.message).join(" | ");
}

const art = { name: "art", service: "sonarr", method: "GET", path: "/items/{itemId}/art", pathParams: { itemId: { type: "id" } }, fields: [], format: "image" };

describe("image actions in the manifest", () => {
  it("must be GET reads without fields or a scope, and only image actions list types", () => {
    expect(issues(withActions([{ ...art, fields: ["id"] }]))).toContain("returns an image");
    expect(issues(withActions([{ ...art, access: "write", method: "POST" }]))).toContain("returns an image");
    expect(issues(withActions([{ name: "x", service: "sonarr", method: "GET", path: "/x", fields: [], accept: ["png"] }]))).toContain("doesn't return an image");
    expect(issues(withActions([{ ...art, accept: ["bmp"] }]))).not.toBe("");
    expect(issues(withActions([{ ...art, accept: ["svg", "png"] }]))).toBe("");
  });
});

describe("status actions in the manifest", () => {
  it("must be GET reads without fields or a scope", () => {
    const ping = { name: "ping", service: "sonarr", method: "GET", path: "/ping", fields: [], format: "status" };
    expect(issues(withActions([ping]))).toBe("");
    expect(issues(withActions([{ ...ping, fields: ["status"] }]))).toContain("returns a status");
    expect(issues(withActions([{ ...ping, access: "write", method: "POST" }]))).toContain("returns a status");
    expect(issues(withActions([{ ...ping, accept: ["png"] }]))).toContain("doesn't return an image");
  });
});

describe("checkWidgetImage", () => {
  it("hands over an accepted raster image as a data: URL", () => {
    expect(checkWidgetImage(png(300, 450), DEFAULT_IMAGE_TYPES, "Jellyfin")).toMatch(/^data:image\/png;base64,/);
  });

  it("goes by the bytes and the accepted types, never a claimed type", () => {
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect(() => checkWidgetImage(html, DEFAULT_IMAGE_TYPES, "Jellyfin")).toThrow("didn't answer with an image");
    expect(() => checkWidgetImage(svg("<rect/>"), DEFAULT_IMAGE_TYPES, "Jellyfin")).toThrow("didn't answer with an image");
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 10, 0, 10, 0, 0, 0, 0]);
    expect(() => checkWidgetImage(gif, DEFAULT_IMAGE_TYPES, "Jellyfin")).toThrow("didn't answer with an image");
    expect(checkWidgetImage(gif, ["gif"], "Jellyfin")).toMatch(/^data:image\/gif;base64,/);
  });

  it("refuses images too large in pixels, or unreadable", () => {
    expect(() => checkWidgetImage(png(5000, 10), DEFAULT_IMAGE_TYPES, "Plex")).toThrow("4096×4096");
    expect(() => checkWidgetImage(png(0, 10), DEFAULT_IMAGE_TYPES, "Plex")).toThrow("couldn't be read");
  });

  it("takes an SVG only when asked for, and only without active content", () => {
    expect(checkWidgetImage(svg("<rect width=\"5\" height=\"5\"/>"), ["svg"], "Daily")).toMatch(/^data:image\/svg\+xml;base64,/);
    for (const active of ["<script>alert(1)</script>", "<rect onload=\"alert(1)\"/>", "<foreignObject><div/></foreignObject>"]) {
      expect(() => checkWidgetImage(svg(active), ["svg"], "Daily"), active).toThrow("active content");
    }
    // A link to an outside image is repaired away (as for icons): the widget gets the cleaned file.
    const cleaned = checkWidgetImage(svg("<rect/><image href=\"https://evil.example/x.png\"/>"), ["svg"], "Daily");
    expect(Buffer.from(cleaned.split(",")[1] ?? "", "base64").toString("utf8")).not.toContain("evil.example");
  });
});

describe("the response cache's memory budget", () => {
  it("doesn't keep an entry larger than a quarter of the budget", () => {
    const cache = new ResponseCache();
    cache.set("big", "x".repeat(9 * 1024 * 1024), 60);
    expect(cache.get("big")).toBeUndefined();
  });

  it("lets the oldest entries go when the total is over budget", () => {
    const cache = new ResponseCache();
    const chunk = "x".repeat(7 * 1024 * 1024);
    for (const key of ["a", "b", "c", "d", "e"]) {
      cache.set(key, chunk, 60);
    }
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("e")).toBe(chunk);
    cache.clear();
    expect(cache.get("e")).toBeUndefined();
  });
});
