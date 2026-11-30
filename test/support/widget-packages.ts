/**
 * Purpose: Builds widget package zips for tests.
 * Responsibilities: Zip a manifest and UI files (fflate), give the calendar's real manifest, and a small manifest
 *                   with a write action (to test that guests can't use it).
 * Public APIs: zipPackage, calendarManifest, writerManifest, packageBase64
 * Dependencies: fflate, node:fs
 */
import { readFileSync } from "node:fs";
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

export function calendarManifest(): Record<string, unknown> {
  return JSON.parse(readFileSync("widgets/calendar/manifest.json", "utf8")) as Record<string, unknown>;
}

/** A widget that can read tags and start a command (a write), on Sonarr. */
export function writerManifest(): Record<string, unknown> {
  return {
    sdk: 1, id: "writer", version: "1.0.0", title: "Writer", description: "Test widget with a write action.",
    services: { sonarr: { label: "Sonarr", secretHeader: "X-Api-Key" } },
    settings: [{ type: "services", key: "services", label: "Sonarr", kinds: ["sonarr"], min: 1, max: 1 }],
    actions: [
      { name: "tags", service: "sonarr", method: "GET", path: "/api/v3/tag", fields: ["id", "label"] },
      { name: "refresh", service: "sonarr", access: "write", method: "POST", path: "/api/v3/command", body: { name: { type: "enum", values: ["RefreshSeries"] } }, fields: ["id", "status"] },
    ],
    ui: { entry: "index.html" },
  };
}
