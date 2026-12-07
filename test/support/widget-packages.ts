/**
 * Purpose: Builds widget package zips for tests.
 * Responsibilities: Zip a manifest and UI files (fflate), give the calendar's real manifest and package, and a
 *                   small manifest with a write action (to test that guests can't use it), and a Tautulli-like stats
 *                   manifest with people (for people views), a Seerr-like manifest people sign in to themselves, and
 *                   one whose Plex and Jellyfin are signed in to at the service (with a Tautulli the Plex account links to).
 * Public APIs: zipPackage, calendarManifest, calendarPackageBase64, writerManifest, statsManifest, requestsManifest, flowsManifest, packageBase64, CALENDAR_FIXTURE
 * Dependencies: fflate, node:fs, node:path
 * Notes: The calendar ships from the Rawn repository, not with Calomir; test/fixtures/widgets/calendar is a copy of
 *        its built package (manifest.json and ui/), so the tests use a real widget.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { strToU8, zipSync } from "fflate";

export function zipPackage(manifest: unknown, files: Readonly<Record<string, string>> = { "ui/index.html": "<!doctype html><title>w</title><script type=\"module\" src=\"app.js\"></script>", "ui/app.js": "console.log('widget');" }): Uint8Array {
  const entries: Record<string, Uint8Array> = { "manifest.json": strToU8(JSON.stringify(manifest)) };
  for (const [path, content] of Object.entries(files)) {
    entries[path] = strToU8(content);
  }
  return zipSync(entries);
}

export function packageBase64(manifest: unknown, files?: Readonly<Record<string, string>>): string {
  return Buffer.from(zipPackage(manifest, files)).toString("base64");
}

/** The calendar widget's built package (from the Rawn repository). */
export const CALENDAR_FIXTURE = "test/fixtures/widgets/calendar";

export function calendarManifest(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(CALENDAR_FIXTURE, "manifest.json"), "utf8")) as Record<string, unknown>;
}

/** The real calendar package as an upload body's base64 zip. */
export function calendarPackageBase64(): string {
  const entries: Record<string, Uint8Array> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else {
        entries[relative(CALENDAR_FIXTURE, full).split(sep).join("/")] = readFileSync(full);
      }
    }
  };
  walk(CALENDAR_FIXTURE);
  return Buffer.from(zipSync(entries)).toString("base64");
}

/** A widget that can read tags and start a command (a write), on Sonarr. */
export function writerManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "writer", version: "1.0.0", title: "Writer", description: "Test widget with a write action.",
    services: { sonarr: { label: "Sonarr", secret: { type: "key", header: "X-Api-Key" }, url: "base" } },
    settings: [{ type: "services", key: "services", label: "Sonarr", kinds: ["sonarr"], min: 1, max: 1 }],
    actions: [
      { name: "tags", service: "sonarr", method: "GET", path: "/api/v3/tag", fields: ["id", "label"] },
      { name: "refresh", service: "sonarr", access: "write", method: "POST", path: "/api/v3/command", body: { name: { type: "enum", values: ["RefreshSeries"] } }, fields: ["id", "status"] },
    ],
    ui: { entry: "index.html" },
  };
}

/** A Tautulli-like stats widget whose home stats carry people, with a users list for linking accounts. */
export function statsManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "stats", version: "1.0.0", title: "Stats", description: "Test media stats widget.", ui: { entry: "index.html" },
    services: { tautulli: { label: "Tautulli", url: "base", secret: { type: "key", query: "apikey" } } },
    settings: [{ type: "services", key: "services", label: "Tautulli", kinds: ["tautulli"], min: 1, max: 1 }],
    actions: [
      { name: "homeStats", service: "tautulli", method: "GET", path: "/api/v2", query: { cmd: { type: "fixed", value: "get_home_stats" } }, cacheSeconds: 60,
        fields: ["response.data.stat_id", "response.data.rows.user_id", "response.data.rows.friendly_name", "response.data.rows.user_thumb", "response.data.rows.total_plays"],
        people: [{ items: "response.data.rows", id: "user_id", names: ["friendly_name"], images: ["user_thumb"], accounts: { action: "users", items: "response.data", id: "user_id", label: "friendly_name", email: "email" } }] },
      { name: "users", service: "tautulli", method: "GET", path: "/api/v2", query: { cmd: { type: "fixed", value: "get_users" } }, fields: ["response.data.user_id", "response.data.friendly_name", "response.data.email"] },
    ],
  };
}

/** A Seerr-like widget whose service each person signs in to themselves (local accounts, a session cookie). */
export function requestsManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "requests", version: "1.0.0", title: "Requests", description: "Test widget for a service people sign in to themselves.", ui: { entry: "index.html" },
    services: { seerr: { label: "Seerr", url: "base", userSignIn: true, testPath: "/api/v1/auth/me", secret: { type: "login", session: {
      signIn: { method: "POST", path: "/api/v1/auth/local", json: { email: "{username}", password: "{password}" } }, keep: { from: "cookie", names: ["connect.sid"] },
    } } } },
    settings: [{ type: "services", key: "services", label: "Seerr", kinds: ["seerr"], min: 1, max: 1 }],
    actions: [
      { name: "me", service: "seerr", method: "GET", path: "/api/v1/auth/me", fields: ["id", "email"], cacheSeconds: 60 },
      { name: "request", service: "seerr", access: "write", method: "POST", path: "/api/v1/request", fields: ["id"], body: { mediaId: { type: "integer", min: 1, max: 9999999 }, mediaType: { type: "fixed", value: "movie" } } },
    ],
  };
}

/** Plex and Jellyfin signed in to at the service itself (plex.tv, Quick Connect), and a Tautulli Plex accounts link to. */
export function flowsManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "media", version: "1.0.0", title: "Media", description: "Test widget for sign-ins at the service.", ui: { entry: "index.html" },
    services: {
      plex: { label: "Plex", url: "base", userSignIn: true, signInFlow: "plex", testPath: "/identity", secret: { type: "key", label: "Plex token", header: "X-Plex-Token" }, whoAmI: { linkKinds: ["tautulli"] } },
      jellyfin: { label: "Jellyfin", url: "base", userSignIn: true, signInFlow: "jellyfin", testPath: "/System/Info", secret: { type: "key", header: "Authorization", format: "MediaBrowser Token=\"{secret}\"" }, whoAmI: { linkKinds: [] } },
      tautulli: { label: "Tautulli", url: "base", testPath: "/api/v2", secret: { type: "key", query: "apikey" } },
    },
    settings: [{ type: "services", key: "services", label: "Servers", kinds: ["plex", "jellyfin", "tautulli"], min: 1, max: 3 }],
    actions: [
      { name: "identity", service: "plex", method: "GET", path: "/identity", fields: ["machineIdentifier"] },
      { name: "info", service: "jellyfin", method: "GET", path: "/System/Info", fields: ["ServerName"] },
      { name: "stats", service: "tautulli", method: "GET", path: "/api/v2", fields: ["response.result"] },
    ],
  };
}
