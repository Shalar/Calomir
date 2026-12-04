/**
 * Purpose: Unit tests for menuLinkFor: which menu app a widget's link belongs to, and how a link on an app's ping
 *          (internal) address is rewritten onto its public address.
 * Dependencies: vitest, ../../src/menu/menu-links
 */
import { describe, expect, it } from "vitest";
import { menuLinkFor } from "../../src/menu/menu-links.js";
import type { SnapshotEntry } from "../../src/menu/menu-types.js";

const item = (id: string, url: string, extra: Partial<SnapshotEntry> = {}): SnapshotEntry => ({
  id, kind: "item", parentId: null, position: id, label: id, url, pingUrl: null, openMode: "frame", icon: null, enabled: true,
  frameStatus: "allowed", version: 1, allowGroups: [], denyGroups: [], allowUsers: [], denyUsers: [], ...extra,
});

describe("menuLinkFor", () => {
  const items = [
    item("sonarr", "https://sonarr.example/", { pingUrl: "http://sonarr:8989/" }),
    item("proxied", "https://apps.example/radarr", { pingUrl: "http://radarr:7878/" }),
    item("subpath", "https://apps.example/lidarr/", { pingUrl: "http://arr-host:8080/lidarr" }),
    item("tab", "https://bazarr.example/", { pingUrl: "http://bazarr:6767/", openMode: "tab" }),
    item("blocked", "https://prowlarr.example/", { frameStatus: "blocked" }),
  ];

  it("rewrites a link on a ping address onto the public address, keeping path, query and fragment", () => {
    expect(menuLinkFor(items, "http://sonarr:8989/series/the-show?x=1#top")).toEqual({ url: "https://sonarr.example/series/the-show?x=1#top", itemId: "sonarr" });
    expect(menuLinkFor(items, "http://radarr:7878/movie/1")).toEqual({ url: "https://apps.example/radarr/movie/1", itemId: "proxied" });
    expect(menuLinkFor(items, "http://arr-host:8080/lidarr/artist/2")).toEqual({ url: "https://apps.example/lidarr/artist/2", itemId: "subpath" });
    expect(menuLinkFor(items, "http://sonarr:8989")).toEqual({ url: "https://sonarr.example/", itemId: "sonarr" });
  });

  it("keeps a link on the public address, naming the app", () => {
    expect(menuLinkFor(items, "https://sonarr.example/calendar")).toEqual({ url: "https://sonarr.example/calendar", itemId: "sonarr" });
  });

  it("maps but names no frame for apps that open in a tab or refuse framing", () => {
    expect(menuLinkFor(items, "http://bazarr:6767/series")).toEqual({ url: "https://bazarr.example/series", itemId: null });
    expect(menuLinkFor(items, "https://prowlarr.example/search")).toEqual({ url: "https://prowlarr.example/search", itemId: null });
  });

  it("leaves everything else alone, matching whole segments and exact origins", () => {
    expect(menuLinkFor(items, "http://arr-host:8080/lidarr2/x")).toEqual({ url: "http://arr-host:8080/lidarr2/x", itemId: null });
    expect(menuLinkFor(items, "https://sonarr:8989/series")).toEqual({ url: "https://sonarr:8989/series", itemId: null });
    expect(menuLinkFor(items, "https://imdb.com/title/tt1/")).toEqual({ url: "https://imdb.com/title/tt1/", itemId: null });
    expect(menuLinkFor([], "http://sonarr:8989/")).toEqual({ url: "http://sonarr:8989/", itemId: null });
  });
});
