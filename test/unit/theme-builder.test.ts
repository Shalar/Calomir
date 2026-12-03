/**
 * Purpose: Unit tests for the theme builder's model and token list, against the real theme catalog.
 * Responsibilities: The builder lists exactly the contract's tokens; a theme read for the builder and written back
 *                   passes the checks with the same values; the light mode holds only differences; one look stays
 *                   one look; optional tokens are written only when set; a flat backdrop follows the background and a
 *                   gradient's stops keep their aliases; hex conversion; the bundle holds theme.json and only the used
 *                   images; images are checked for type and size; preview CSS gets the chosen images' addresses.
 * Dependencies: vitest, src/themes, frontend/src/admin/theme-builder
 */
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildBundle, imageProblem, previewCssWithImages, usedImageFiles } from "../../frontend/src/admin/theme-builder/builder-bundle.js";
import { BUILDER_TOKENS } from "../../frontend/src/admin/theme-builder/builder-tokens.js";
import { fromValues, hexToDtcg, isOptionalSet, isPlainGradient, plainGradient, joinHex, splitHex, toDocument, withModes, withValue } from "../../frontend/src/admin/theme-builder/builder-model.js";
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

  it("keeps a flat backdrop flat when the background changes, and writes a gradient with its aliases", async () => {
    const catalog = await ThemeCatalog.create();
    const source = catalog.builderValues("calomir");
    if (source === undefined) {
      throw new Error("no built-in theme");
    }
    const theme = fromValues(source, "Gradient");
    expect(theme.values["dark"]?.["backdrop.gradient"]).toEqual(plainGradient());
    const recoloured = withValue(theme, "dark", "color.background", "#202040");
    expect(isOptionalSet(recoloured, "backdrop.gradient")).toBe(false);

    const stops = [{ color: "{color.background}", position: 0 }, { color: "#336699", position: 0.6 }, { color: "{color.accent}", position: 1 }];
    const gradient = withValue(withValue(theme, "dark", "backdrop.gradient", stops), "dark", "backdrop.gradient-angle", 135);
    expect(isPlainGradient(stops, gradient.values["dark"]?.["color.background"])).toBe(false);
    const installed = await catalog.install("gradient", toDocument(gradient));
    expect(installed.ok, JSON.stringify(installed.errors)).toBe(true);
    const read = catalog.builderValues("gradient");
    expect(read?.values["dark"]?.["backdrop.gradient-angle"]).toBe(135);
    expect(read?.values["light"]?.["backdrop.gradient-angle"]).toBe(180);
    expect((read?.values["dark"]?.["backdrop.gradient"] as readonly { position: number }[] | undefined)?.map((stop) => stop.position)).toEqual([0, 0.6, 1]);
  });

  it("bundles theme.json with only the images a mode uses", async () => {
    const catalog = await ThemeCatalog.create();
    const source = catalog.builderValues("calomir");
    if (source === undefined) {
      throw new Error("no built-in theme");
    }
    const theme = withValue(withValue(fromValues(source, "Icons"), "dark", "brand.icon", "icon-dark"), "light", "brand.icon", "icon");
    expect(usedImageFiles(theme).sort()).toEqual(["icon", "icon-dark"]);
    const svg = new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/svg+xml" });
    const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
    const files = unzipSync(await buildBundle(toDocument(theme), theme, { icon: { blob: svg, id: 1 }, "icon-dark": { blob: png, id: 2 }, backdrop: { blob: png, id: 3 } }));
    expect(Object.keys(files).sort()).toEqual(["icon-dark.png", "icon.svg", "theme.json"]);
    expect((JSON.parse(strFromU8(files["theme.json"] ?? new Uint8Array())) as { name: string }).name).toBe("Icons");
  });

  it("checks image files for type and size", () => {
    expect(imageProblem("icon", new Blob(["x"], { type: "image/jpeg" }))).toBe("type");
    expect(imageProblem("backdrop-light", new Blob(["x"], { type: "image/jpeg" }))).toBeUndefined();
    expect(imageProblem("backdrop", new Blob([new Uint8Array(1024 * 1024 + 1)], { type: "image/png" }))).toBe("size");
  });

  it("swaps the draft's image addresses in preview CSS for the chosen files", () => {
    const css = 'a{background:url("/api/themes/images/theme-builder-draft-backdrop-dark")} b{background:url("/api/themes/images/theme-other-icon")}';
    expect(previewCssWithImages(css, "builder-draft", { "backdrop-dark": "blob:x/1" })).toBe('a{background:url("blob:x/1")} b{background:url("/api/themes/images/theme-other-icon")}');
  });
});
