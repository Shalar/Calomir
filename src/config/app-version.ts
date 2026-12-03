/**
 * Purpose: The running Calomir's version, as package.json states it.
 * Responsibilities: Find Calomir's package.json above this file (the same in the source tree, the build and the
 *                   container) and read its version once.
 * Public APIs: appVersion
 * Dependencies: node:fs, node:path
 * Notes: Release tags are "v" + this version (see AGENTS.md), so the update checker compares against it.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

let cached: string | undefined;

export function appVersion(): string {
  if (cached !== undefined) {
    return cached;
  }
  let dir = import.meta.dirname;
  for (let depth = 0; depth < 6; depth += 1) {
    const file = join(dir, "package.json");
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { name?: unknown; version?: unknown };
      if (parsed.name === "calomir" && typeof parsed.version === "string") {
        cached = parsed.version;
        return cached;
      }
    }
    dir = dirname(dir);
  }
  cached = "0.0.0";
  return cached;
}
