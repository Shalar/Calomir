/**
 * Purpose: Unit tests for the theme contract's contrast pairs on Calomir's highlights and layers (selected tabs on accent-soft,
 *          danger buttons, notes), declared as contract pairs with "under" (theme-engine 0.5): translucent colours
 *          judged as they show, the built-in and example themes passing, and themes installed before only warning.
 * Dependencies: vitest, node:fs, ../../src/themes/theme-catalog
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ThemeCatalog } from "../../src/themes/theme-catalog.js";

type TokenGroup = Record<string, unknown>;
interface ThemeDocument {
  sets: { base: { sources: TokenGroup[] } };
}

const HARBOR = readFileSync(new URL("../../examples/themes/harbor.theme.json", import.meta.url), "utf8");
const BUILTIN = readFileSync(new URL("../../src/themes/builtin/calomir.theme.json", import.meta.url), "utf8");

const pink = (alpha: number): TokenGroup => ({ $value: { colorSpace: "srgb", components: [1, 0.2, 0.3333], alpha } });

/** Harbor with its dark-mode colours changed. */
function harborWith(colors: Readonly<Record<string, TokenGroup | undefined>>): ThemeDocument {
  const theme = JSON.parse(HARBOR) as ThemeDocument;
  const base = theme.sets.base.sources[0] ?? {};
  const merged: Record<string, unknown> = { ...(base["color"] as TokenGroup) };
  for (const [name, value] of Object.entries(colors)) {
    if (value === undefined) {
      Reflect.deleteProperty(merged, name);
    } else {
      merged[name] = value;
    }
  }
  theme.sets.base.sources[0] = { ...base, color: merged };
  return theme;
}

describe("contrast on highlights and layers", () => {
  it("passes the built-in and example themes", async () => {
    const catalog = await ThemeCatalog.create();
    expect((await catalog.check("harbor", JSON.parse(HARBOR))).errors).toEqual([]);
    // The built-in theme loads without the catalog's check, so check a copy of it.
    expect((await catalog.check("calomir-copy", JSON.parse(BUILTIN))).errors).toEqual([]);
  });

  it("judges a translucent highlight as it shows: a 28% tint reads, the full colour doesn't", async () => {
    const catalog = await ThemeCatalog.create();
    expect((await catalog.check("tint", harborWith({ "accent-soft": pink(0.28) }))).ok).toBe(true);
    const solid = await catalog.check("solid", harborWith({ "accent-soft": pink(1) }));
    expect(solid.ok).toBe(false);
    expect(solid.errors).toEqual([expect.objectContaining({ tokenPath: "color.text-primary", variant: "mode=dark" })]);
    // A translucent highlight is judged over the card and the page (the contract's "under"); a solid one needs neither.
    expect(solid.errors[0]?.message).toMatch(/color\.text-primary on color\.accent-soft( over color\.(surface|background))? has a contrast ratio/);
  });

  it("checks danger buttons' text, which follows on-accent unless a theme sets on-danger", async () => {
    const catalog = await ThemeCatalog.create();
    const bright = { danger: pink(1) };
    const unset = await catalog.check("unset", harborWith({ ...bright, "on-danger": undefined }));
    expect(unset.errors.map((error) => error.message)).toContainEqual(expect.stringContaining("color.on-danger on color.danger"));
    const dark: TokenGroup = { $value: { colorSpace: "srgb", components: [0.06, 0.06, 0.1], alpha: 1 } };
    expect((await catalog.check("dark", harborWith({ ...bright, "on-danger": dark }))).ok).toBe(true);
  });

  it("only warns for a theme installed before the check, so an upgrade never drops it", async () => {
    const catalog = await ThemeCatalog.create();
    const old = harborWith({ "accent-soft": pink(1) });
    const stored = await catalog.install("old", old, undefined, true);
    expect(stored.ok).toBe(true);
    expect(stored.warnings.map((warning) => warning.message)).toContainEqual(expect.stringContaining("color.accent-soft"));
    expect((await catalog.install("again", old)).ok).toBe(false);
  });
});
