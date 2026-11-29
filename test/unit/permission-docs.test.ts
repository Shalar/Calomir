/**
 * Purpose: Keeps docs/permissions.md in step with the permission catalog.
 * Responsibilities: Fail when a permission is missing from the guide's table.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSION_CATALOG } from "../../src/permissions/permission-catalog.js";

describe("permissions guide", () => {
  const guide = readFileSync("docs/permissions.md", "utf8");

  it.each(PERMISSION_CATALOG.map((permission) => [permission.name, permission.title]))("documents %s as \"%s\"", (name, title) => {
    expect(guide).toContain(`| \`${name}\` | ${title} |`);
  });
});
