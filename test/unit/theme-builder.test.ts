/**
 * Purpose: Unit tests for the theme builder's model and token list, against the real theme catalog.
 * Responsibilities: The builder lists exactly the contract's tokens; a theme read for the builder and written back
 *                   passes the checks with the same values; the light mode holds only differences; one look stays
 *                   one look; optional tokens are written only when set; hex conversion.
 * Dependencies: vitest, src/themes, frontend/src/admin/theme-builder
 */
import { describe, expect, it } from "vitest";
import { BUILDER_TOKENS } from "../../frontend/src/admin/theme-builder/builder-tokens.js";
import { fromValues, hexToDtcg, isOptionalSet, joinHex, splitHex, toDocument, withModes, withValue } from "../../frontend/src/admin/theme-builder/builder-model.js";
import { ThemeCatalog } from "../../src/themes/theme-catalog.js";
import { themeContract } from "../../src/themes/theme-contract.js";

interface Document {
  sets: { base: { sources: Record<string, Record<string, unknown>>[] } };
  modifiers?: { mode: { default: string; contexts: Record<string, Record<string, Record<string, unknown>>[]> } };
}

describe("theme builder", () => {
  it("lists exactly the theme contract's tokens", () => {
    expect(BUILDER_TOKENS.map((token) => token.path).sort()).toEqual([...themeContract.paths].sort());
  });

  it("writes back a theme that passes the checks with the same values", async () => {
    const catalog = await ThemeCatalog.create();
    const source = catalog.builderValues("calomir");
    expect(source).toBeDefined();
    if (source === undefined) {
      return;
    }
    const theme = fromValues(source, "Copy");
    const installed = await catalog.install("copy", toDocument(theme));
    expect(installed.ok, JSON.stringify(installed.errors)).toBe(true);
    expect(installed.modes).toEqual(["dark", "light"]);
    expect(catalog.builderValues("copy")?.values).toEqual(source.values);
  });

  it("puts only the differences into the light mode, and leaves the optional tokens to the base", async () => {
    const catalog = await ThemeCatalog.create();
    const source = catalog.builderValues("calomir");
    if (source === undefined) {
      throw new Error("No built-in theme.");
    }
    const document = toDocument(fromValues(source, "Copy")) as Document;
    const light = document.modifiers?.mode.contexts["light"]?.[0] ?? {};
    expect(document.modifiers?.mode.default).toBe("dark");
    expect(Object.keys(light["radius"] ?? {})).toEqual([]);
    expect(Object.keys(light["color"] ?? {})).toContain("background");
    expect(document.sets.base.sources[0]?.["backdrop"]).toBeUndefined();
    expect(document.sets.base.sources[0]?.["brand"]).toEqual({ logo: { $type: "string", $value: "color" } });

    const tiled = withValue(fromValues(source, "Copy"), "dark", "backdrop.layout", "tile");
    expect(isOptionalSet(tiled, "backdrop.layout")).toBe(true);
    expect(isOptionalSet(tiled, "backdrop.gradient")).toBe(false);
    expect((toDocument(tiled) as Document).sets.base.sources[0]?.["backdrop"]).toEqual({ layout: { $type: "string", $value: "tile" } });
  });

  it("keeps one look as one look", async () => {
    const catalog = await ThemeCatalog.create();
    const source = catalog.builderValues("calomir");
    if (source === undefined) {
      throw new Error("No built-in theme.");
    }
    const single = withModes(fromValues(source, "Single"), false);
    expect(single.modes).toEqual(["default"]);
    const document = toDocument(single) as Document;
    expect(document.modifiers).toBeUndefined();
    const installed = await catalog.install("single", document);
    expect(installed.ok, JSON.stringify(installed.errors)).toBe(true);
    expect(installed.modes).toEqual([]);
    expect(withModes(single, true).modes).toEqual(["dark", "light"]);
  });

  it("converts colours between hex and DTCG", () => {
    expect(splitHex("#1e1b3a3d")).toEqual({ rgb: "#1e1b3a", alpha: 61 / 255 });
    expect(splitHex("#FFFFFF")).toEqual({ rgb: "#ffffff", alpha: 1 });
    expect(joinHex("#1E1B3A", 1)).toBe("#1e1b3a");
    expect(joinHex("#1e1b3a", 0.5)).toBe("#1e1b3a80");
    expect(hexToDtcg("#ff000080")).toEqual({ colorSpace: "srgb", components: [1, 0, 0], alpha: 0.502 });
  });
});
