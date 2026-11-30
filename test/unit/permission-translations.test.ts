/**
 * Purpose: Keeps the interface's permission texts in step with the server's permission catalog.
 * Responsibilities: Every permission in src/permissions/permission-catalog.ts has a title and description in every
 *                   interface catalog, and the English ones say exactly what the server's catalog says.
 * Dependencies: vitest, node:fs, ../../src/permissions/permission-catalog
 * Notes: Settings shows these texts (Users & Groups → Groups); keys replace the dots in a permission's name with "_".
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PERMISSION_CATALOG } from "../../src/permissions/permission-catalog.js";

type Texts = Record<string, { title?: string; description?: string } | undefined>;
const permissionsIn = (language: string): Texts =>
  (JSON.parse(readFileSync(`frontend/src/i18n/locales/${language}.json`, "utf8")) as { permissions?: Texts }).permissions ?? {};

describe("permission translations", () => {
  it("say in English exactly what the server's catalog says", () => {
    const english = permissionsIn("en");
    for (const permission of PERMISSION_CATALOG) {
      expect(english[permission.name.replace(/\./g, "_")], permission.name).toEqual({ title: permission.title, description: permission.description });
    }
    expect(Object.keys(english).sort()).toEqual(PERMISSION_CATALOG.map((permission) => permission.name.replace(/\./g, "_")).sort());
  });

  it("exist in German for every permission", () => {
    const german = permissionsIn("de");
    for (const permission of PERMISSION_CATALOG) {
      const texts = german[permission.name.replace(/\./g, "_")];
      expect(texts?.title, permission.name).toBeTruthy();
      expect(texts?.description, permission.name).toBeTruthy();
    }
  });
});
