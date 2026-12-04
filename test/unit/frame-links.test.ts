/**
 * Purpose: Unit tests for frameItemFor: which menu app a widget's link opens in.
 * Dependencies: vitest, frontend/src/shell/frame-links
 */
import { describe, expect, it } from "vitest";
import type { MenuItemView } from "../../frontend/src/app/types.js";
import { frameItemFor } from "../../frontend/src/shell/frame-links.js";

const item = (id: string, url: string, extra: Partial<MenuItemView> = {}): MenuItemView =>
  ({ kind: "item", id, label: id, url, pingOrigin: null, openMode: "frame", icon: null, frameStatus: "allowed", ...extra });

describe("frameItemFor", () => {
  const items = [
    item("sonarr", "http://sonarr.lan:8989/"),
    item("proxy", "https://apps.example/sonarr"),
    item("proxyRoot", "https://apps.example/"),
    item("tab", "http://radarr.lan:7878/", { openMode: "tab" }),
    item("blocked", "http://lidarr.lan:8686/", { frameStatus: "blocked" }),
    item("unknown", "http://prowlarr.lan:9696/", { frameStatus: "unknown" }),
    item("pinged", "https://radarr.example/", { pingOrigin: "http://radarr:7878" }),
    item("pingedTab", "https://bazarr.example/", { pingOrigin: "http://bazarr:6767", openMode: "tab" }),
  ];
  const match = (link: string): string | undefined => frameItemFor(items, link)?.id;

  it("finds the app a link is under, the longest path winning", () => {
    expect(match("http://sonarr.lan:8989/series/the-show")).toBe("sonarr");
    expect(match("https://apps.example/sonarr/series/x")).toBe("proxy");
    expect(match("https://apps.example/sonarr")).toBe("proxy");
    expect(match("https://apps.example/radarr/movie/1")).toBe("proxyRoot");
    expect(match("http://prowlarr.lan:9696/search")).toBe("unknown");
  });

  it("matches whole path segments and the exact origin only", () => {
    expect(match("https://apps.example/sonarr2/x")).toBe("proxyRoot");
    expect(match("https://sonarr.lan:8989/series/x")).toBeUndefined();
    expect(match("http://sonarr.lan:9999/")).toBeUndefined();
    expect(match("http://evil.example/http://sonarr.lan:8989/")).toBeUndefined();
  });

  it("matches an app by its ping address's origin too, so the server can map the link", () => {
    expect(match("http://radarr:7878/movie/1")).toBe("pinged");
    expect(match("http://bazarr:6767/series")).toBeUndefined();
  });

  it("skips apps that open in a tab or refuse framing, and odd links", () => {
    expect(match("http://radarr.lan:7878/movie/1")).toBeUndefined();
    expect(match("http://lidarr.lan:8686/artist/1")).toBeUndefined();
    expect(match("not a link")).toBeUndefined();
  });
});
