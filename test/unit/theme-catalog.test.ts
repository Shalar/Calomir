/**
 * Purpose: Unit tests for ThemeCatalog and its CSS: fallbacks, install and remove, system mode, previews, and the
 *          hidden base (themes keep their own modes, or their single look).
 * Dependencies: vitest, src/themes/theme-catalog, examples/themes/harbor.theme.json
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ThemeCatalog } from "../../src/themes/theme-catalog.js";

const HARBOR: unknown = JSON.parse(readFileSync("examples/themes/harbor.theme.json", "utf8"));

describe("theme catalog", () => {
  it("falls back from unknown themes and modes", async () => {
    const catalog = await ThemeCatalog.create();
    expect(catalog.select("missing", "sepia")).toMatchObject({ theme: "calomir", mode: "dark" });
    expect(catalog.select(null, "light")).toMatchObject({ theme: "calomir", mode: "light" });
    expect(catalog.select("missing", "system", "also-missing")).toMatchObject({ theme: "calomir", mode: "system" });
  });

  it("installs a theme, lists it with its modes and logo variants, and removes it", async () => {
    const catalog = await ThemeCatalog.create();
    const result = await catalog.install("harbor", HARBOR);
    expect(result).toMatchObject({ ok: true, displayName: "Harbor", modes: ["dark", "light"] });
    expect(catalog.summaries()).toEqual([
      { name: "calomir", displayName: "Calomir", builtin: true, modes: ["dark", "light"], logos: { dark: "color", light: "light" }, icons: { dark: null, light: null }, cards: { dark: { glass: "solid", opacity: 85 }, light: { glass: "solid", opacity: 85 } } },
      { name: "harbor", displayName: "Harbor", builtin: false, modes: ["dark", "light"], logos: { dark: "color", light: "light" }, icons: { dark: null, light: null }, cards: { dark: { glass: "solid", opacity: 85 }, light: { glass: "solid", opacity: 85 } } },
    ]);
    // No choice → the default; a choice that isn't installed (e.g. removed) → the built-in theme, not the default.
    expect(catalog.select(null, "light", "harbor").theme).toBe("harbor");
    expect(catalog.select("missing", "light", "harbor").theme).toBe("calomir");
    expect(catalog.remove("harbor")).toBe(true);
    expect(catalog.remove("calomir")).toBe(false);
    expect(catalog.has("harbor")).toBe(false);
  });

  it("writes system mode as media queries holding only that mode's values", async () => {
    const catalog = await ThemeCatalog.create();
    const css = catalog.cssFor("calomir");
    // The media block holds the engine's rule for that mode and then its card properties (card-glass.ts).
    const light = /@media \(prefers-color-scheme: light\) \{\n((?:[^{}]+\{[^{}]*\}\n?)+)\}/.exec(css)?.[1] ?? "";
    expect(light).toContain('[data-theme="calomir"][data-mode="system"]');
    expect(light).toContain("color-scheme: light");
    expect(light).not.toContain("color-scheme: dark");
    expect(light).toContain("--card-theme-glass: 0;");
    expect(css).not.toContain("<");
    expect(css).not.toContain("data-calomir-unused");
  });

  it("refuses names outside the lowercase pattern", () => {
    expect(ThemeCatalog.isValidName("harbor-2_x")).toBe(true);
    expect(ThemeCatalog.isValidName("Harbor")).toBe(false);
    expect(ThemeCatalog.isValidName("../x")).toBe(false);
  });

  it("keeps a theme without modes a single look, with the base's backdrop in its own colours", async () => {
    const catalog = await ThemeCatalog.create();
    const single = JSON.parse(JSON.stringify(HARBOR)) as { modifiers?: unknown; resolutionOrder: { $ref: string }[] };
    delete single.modifiers;
    single.resolutionOrder = single.resolutionOrder.filter((entry) => entry.$ref.startsWith("#/sets/"));
    const result = await catalog.install("single", single);
    expect(result.ok, JSON.stringify(result.errors)).toBe(true);
    expect(result.modes).toEqual([]);
    const css = catalog.cssFor("single");
    expect(css).not.toContain('data-mode="light"');
    expect(css).toMatch(/--backdrop-layers: linear-gradient\(180deg, rgb\(14\.994 27\.999 36\.006\) 0%/);
    expect(catalog.summaries().map((theme) => theme.name)).toEqual(["calomir", "single"]);
    expect(catalog.has("calomir-base")).toBe(false);
    expect(catalog.isBuiltin("calomir-base")).toBe(true);
    expect(catalog.select("calomir-base", null).theme).toBe("calomir");
  });
});
