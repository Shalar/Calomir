/**
 * Purpose: Builds the CSS for one theme, including the "follow my system" mode.
 * Responsibilities: The engine's own rules ([data-theme] plus one per mode), then, for data-mode="system", each
 *                   mode's values inside a prefers-color-scheme media query; and preview CSS scoped to an element.
 * Public APIs: themeCss, previewCss, themeModes, SYSTEM_MODE
 * Dependencies: @diademwom/theme-engine (Theme)
 * Notes: All CSS comes from the engine, which writes only validated values. A theme without a "mode" modifier has
 *        one look, so system mode is simply its default rule.
 */
import type { Theme } from "@diademwom/theme-engine";
import type { DashboardTokens } from "./theme-contract.js";

export const SYSTEM_MODE = "system";

/** Selector for variants a given output doesn't want; those rules are dropped before the CSS is used. */
const UNUSED = ":root[data-calomir-unused]";

/** Removes the rules written for UNUSED. Engine CSS is flat rules whose values never contain braces. */
function withoutUnused(css: string): string {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((rule) => (rule[1] ?? "").trim() !== UNUSED)
    .map((rule) => `${(rule[1] ?? "").trim()} {${rule[2] ?? ""}}\n`)
    .join("");
}

/** The modes ("dark", "light", ...) the theme defines, in its own order; empty if it has only one look. */
export function themeModes(theme: Theme<DashboardTokens>): string[] {
  return [...(theme.modifiers.find((modifier) => modifier.name === "mode")?.contexts ?? [])];
}

/** The theme's full CSS: default rule, one rule per mode, and system mode via media queries. */
export function themeCss(theme: Theme<DashboardTokens>): string {
  const parts = [theme.toCss()];
  for (const mode of themeModes(theme).filter((candidate) => candidate === "dark" || candidate === "light")) {
    const rules = withoutUnused(theme.toCss({
      selector: (variant, name) => (variant.input["mode"] === mode ? `[data-theme="${name}"][data-mode="${SYSTEM_MODE}"]` : UNUSED),
    }));
    parts.push(`@media (prefers-color-scheme: ${mode}) {\n${rules}}\n`);
  }
  return parts.join("\n");
}

/**
 * CSS that applies the theme inside any element with data-theme-preview="<name>" (and data-mode for a mode), so an
 * admin can see a theme before installing it without changing the page around it.
 */
export function previewCss(theme: Theme<DashboardTokens>, name: string): string {
  return theme.toCss({
    // With a selector the engine writes one rule per variant; the default variant also styles a preview with no mode.
    selector: (variant) => {
      const scoped = `[data-theme-preview="${name}"]`;
      const withMode = variant.input["mode"] === undefined ? scoped : `${scoped}[data-mode="${variant.input["mode"]}"]`;
      return variant.isDefault ? `${scoped}, ${withMode}` : withMode;
    },
  });
}
