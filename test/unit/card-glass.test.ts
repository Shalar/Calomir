/**
 * Purpose: Unit tests for glass cards: the card tokens' defaults and limits, the card properties in each theme's CSS
 *          (per mode, system mode and previews), the per-mode summary, and the readability check glass needs.
 * Dependencies: vitest, src/themes/theme-catalog, src/themes/appearance-settings, examples/themes/harbor.theme.json
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { userAppearanceSchema } from "../../src/themes/appearance-settings.js";
import { ThemeCatalog } from "../../src/themes/theme-catalog.js";

type TokenGroup = Record<string, unknown>;
interface ThemeDocument {
  sets: { base: { sources: TokenGroup[] } };
  modifiers: { mode: { contexts: { light: TokenGroup[] } } };
}

const HARBOR = readFileSync("examples/themes/harbor.theme.json", "utf8");

/** Harbor with the given card tokens in its base (dark) set and, optionally, its light mode. */
function harborWith(dark: TokenGroup, light?: TokenGroup): ThemeDocument {
  const theme = JSON.parse(HARBOR) as ThemeDocument;
  theme.sets.base.sources[0] = { ...theme.sets.base.sources[0], card: dark };
  if (light !== undefined) {
    const context = theme.modifiers.mode.contexts.light[0] ?? {};
    theme.modifiers.mode.contexts.light[0] = { ...context, card: light };
  }
  return theme;
}

const FROSTED_80 = {
  glass: { $type: "string", $value: "frosted" },
  "glass-opacity": { $type: "string", $value: "80" },
  "glass-blur": { $type: "dimension", $value: { value: 10, unit: "px" } },
};

/** The declarations of the last rule in `css` written for exactly `selector`. */
function rule(css: string, selector: string): string {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((match) => (match[1] ?? "").trim() === selector);
  return rules.at(-1)?.[2] ?? "";
}

describe("glass cards", () => {
  it("gives every theme solid cards unless it asks for glass", async () => {
    const catalog = await ThemeCatalog.create();
    const css = catalog.cssFor("calomir");
    for (const selector of ['[data-theme="calomir"]', '[data-theme="calomir"][data-mode="dark"]', '[data-theme="calomir"][data-mode="light"]']) {
      const declarations = rule(css, selector);
      expect(declarations).toContain("--card-theme-glass: 0;");
      expect(declarations).toContain("--card-theme-filter: none;");
      expect(declarations).toContain("--card-theme-opacity: 0.85;");
    }
    expect(catalog.summaries().find((theme) => theme.name === "calomir")?.cards).toEqual({ dark: { glass: "solid", opacity: 85 }, light: { glass: "solid", opacity: 85 } });
  });

  it("writes a theme's glass per mode, in system mode and in its preview", async () => {
    const catalog = await ThemeCatalog.create();
    const result = await catalog.install("glassy", harborWith(FROSTED_80, { glass: { $value: "solid" } }));
    expect(result.ok).toBe(true);
    const css = catalog.cssFor("glassy");
    const dark = rule(css, '[data-theme="glassy"][data-mode="dark"]');
    expect(dark).toContain("--card-theme-glass: 1;");
    expect(dark).toContain("--card-theme-opacity: 0.8;");
    expect(dark).toContain("--card-theme-blur: 10px;");
    expect(dark).toContain("--card-theme-filter: blur(10px) saturate(1.8);");
    // A visitor who picks frosted glass gets the theme's blur, in every mode.
    expect(dark).toContain("--card-glass-blur: 10px;");
    expect(rule(css, '[data-theme="glassy"][data-mode="light"]')).toContain("--card-glass-blur: 10px;");
    expect(dark).toContain("--card-theme-frost: 1;");
    expect(rule(css, '[data-theme="glassy"][data-mode="light"]')).toContain("--card-theme-filter: none;");
    // Follow my device: each media query carries that mode's cards.
    const system = /@media \(prefers-color-scheme: dark\) \{\n((?:[^{}]+\{[^{}]*\}\n?)+)\}/.exec(css)?.[1] ?? "";
    expect(rule(system, '[data-theme="glassy"][data-mode="system"]')).toContain("--card-theme-frost: 1;");
    expect(result.previewCss).toContain('[data-theme-preview="glassy"][data-mode="dark"] {\n  --card-theme-glass: 1;');
    expect(catalog.summaries().find((theme) => theme.name === "glassy")?.cards).toEqual({ dark: { glass: "frosted", opacity: 80 }, light: { glass: "solid", opacity: 80 } });
  });

  it("refuses card values outside the contract: unknown looks and opacities below 60%", async () => {
    const catalog = await ThemeCatalog.create();
    expect((await catalog.check("odd", harborWith({ glass: { $type: "string", $value: "mirror" } }))).ok).toBe(false);
    expect((await catalog.check("thin", harborWith({ glass: { $type: "string", $value: "tinted" }, "glass-opacity": { $type: "string", $value: "40" } }))).ok).toBe(false);
  });

  it("refuses glass whose text would be hard to read over the backdrop, and accepts the same theme with solid cards", async () => {
    const catalog = await ThemeCatalog.create();
    const grey = (value: number): TokenGroup => ({ $value: { colorSpace: "srgb", components: [value, value, value], alpha: 1 } });
    // Dark mode: white text, mid-grey hints on a near-black card (5.2:1), and a mid-grey backdrop stop that white text
    // still reads on (5.7:1). On a 60% card over that stop the hints fall to about 3.6:1: only the glass check sees it.
    const withBackdrop = (card: TokenGroup, stop = 0.4): ThemeDocument => {
      const theme = harborWith(card, { glass: { $value: "solid" } });
      const base = theme.sets.base.sources[0] ?? {};
      const colors = { ...(base["color"] as TokenGroup), surface: grey(0.06), "surface-strong": grey(0.06), background: grey(0.06), "text-primary": grey(1), "text-muted": grey(0.55) };
      const gradient = { $type: "gradient", $value: [{ color: "{color.background}", position: 0 }, { color: grey(stop)["$value"], position: 1 }] };
      theme.sets.base.sources[0] = { ...base, color: colors, backdrop: { gradient } };
      // Light mode keeps a flat backdrop, so only dark mode is in question.
      const light = theme.modifiers.mode.contexts.light[0] ?? {};
      theme.modifiers.mode.contexts.light[0] = { ...light, backdrop: { gradient: { $value: [{ color: "{color.background}", position: 0 }, { color: "{color.background}", position: 1 }] } } };
      return theme;
    };
    const refused = await catalog.check("thin", withBackdrop({ glass: { $type: "string", $value: "tinted" }, "glass-opacity": { $type: "string", $value: "60" } }));
    expect(refused.ok).toBe(false);
    expect(refused.errors).toEqual([expect.objectContaining({ tokenPath: "card.glass-opacity", variant: "mode=dark" })]);
    expect(refused.errors[0]?.message).toContain("color.text-muted on a tinted glass card (60% fill) over the backdrop");
    expect((await catalog.check("solid", withBackdrop({ glass: { $type: "string", $value: "solid" } }))).ok).toBe(true);
    // Frosted glass is 35 points lighter, but judged over the blurred (average) backdrop: at 60% (a 25% fill) over the
    // same backdrop the hints still read, since the blur blends the grey stop into the dark page; over a lighter
    // one (that white text still reads on) they don't.
    expect((await catalog.check("frosted", withBackdrop({ glass: { $type: "string", $value: "frosted" }, "glass-opacity": { $type: "string", $value: "60" } }))).ok).toBe(true);
    const thinFrost = await catalog.check("frost", withBackdrop({ glass: { $type: "string", $value: "frosted" }, "glass-opacity": { $type: "string", $value: "60" } }, 0.45));
    expect(thinFrost.ok).toBe(false);
    expect(thinFrost.errors.map((error) => error.message)).toContainEqual(expect.stringContaining("color.text-muted on a frosted glass card (25% fill) over the backdrop"));
  });

  it("accepts a user's card choice on its own, and only the opacity steps", () => {
    expect(userAppearanceSchema.safeParse({ card: "frosted", cardOpacity: 80 }).success).toBe(true);
    expect(userAppearanceSchema.safeParse({ card: null, cardOpacity: null }).success).toBe(true);
    expect(userAppearanceSchema.safeParse({ theme: null, mode: "dark" }).success).toBe(true);
    expect(userAppearanceSchema.safeParse({ cardOpacity: 82 }).success).toBe(false);
    expect(userAppearanceSchema.safeParse({ cardOpacity: 50 }).success).toBe(false);
    expect(userAppearanceSchema.safeParse({ card: "mirror" }).success).toBe(false);
  });
});
