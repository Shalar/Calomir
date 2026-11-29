/**
 * Purpose: Keeps the translation catalogs in step with each other and with the supported-language list.
 * Responsibilities: Every catalog has exactly the English keys, each translation uses the same {{placeholders}} as
 *                   the English text, nothing is empty, and each supported language has a catalog (and vice versa).
 * Dependencies: vitest, node:fs, src/i18n/languages, frontend/src/i18n/locales/*.json
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../../src/i18n/languages.js";

const DIR = "frontend/src/i18n/locales";

/** "a.b.c" → text, for every string in a nested catalog. */
function flatten(value: unknown, prefix = ""): Map<string, string> {
  const result = new Map<string, string>();
  if (typeof value === "string") {
    result.set(prefix, value);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      for (const [path, text] of flatten(child, prefix === "" ? key : `${prefix}.${key}`)) {
        result.set(path, text);
      }
    }
  }
  return result;
}

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((match) => match[1] ?? ""))].sort();

const catalogs = new Map(readdirSync(DIR).filter((file) => file.endsWith(".json"))
  .map((file) => [file.replace(/\.json$/, ""), flatten(JSON.parse(readFileSync(`${DIR}/${file}`, "utf8")))]));
const english = catalogs.get("en") ?? new Map<string, string>();
const others = [...catalogs.keys()].filter((code) => code !== "en");

describe("translation catalogs", () => {
  it("has a catalog for exactly the supported languages", () => {
    expect([...catalogs.keys()].sort()).toEqual(SUPPORTED_LANGUAGES.map((language) => language.code).sort());
  });

  it.each(others)("%s has exactly the English keys", (code) => {
    const keys = [...(catalogs.get(code)?.keys() ?? [])].sort();
    expect(keys).toEqual([...english.keys()].sort());
  });

  it.each(others)("%s uses the same placeholders as English in every string", (code) => {
    const catalog = catalogs.get(code) ?? new Map<string, string>();
    const mismatched = [...english].filter(([key, text]) => {
      const translated = catalog.get(key);
      return translated !== undefined && placeholders(translated).join(",") !== placeholders(text).join(",");
    }).map(([key]) => key);
    expect(mismatched).toEqual([]);
  });

  it.each([...catalogs.keys()])("%s has no empty strings", (code) => {
    expect([...(catalogs.get(code) ?? new Map<string, string>())].filter(([, text]) => text.trim() === "").map(([key]) => key)).toEqual([]);
  });
});
