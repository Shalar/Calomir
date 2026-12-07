/**
 * Purpose: Builds widget package zips for tests.
 * Responsibilities: Zip a manifest and UI files (fflate), give the calendar's real manifest and package, and a
 *                   small manifest with a write action (to test that guests can't use it).
 * Public APIs: zipPackage, calendarManifest, calendarPackageBase64, writerManifest, packageBase64, CALENDAR_FIXTURE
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
