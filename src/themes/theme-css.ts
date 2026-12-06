/**
 * Purpose: Builds the CSS for one theme, including the "follow my system" mode.
 * Responsibilities: The engine's own rules ([data-theme] plus one per mode), then, for data-mode="system", each
 *                   mode's values inside a prefers-color-scheme media query; and preview CSS scoped to an element.
 *                   Each rule's card properties (card-glass.ts) follow it under the same selector.
 * Public APIs: themeCss, previewCss, themeModes, SYSTEM_MODE
 * Dependencies: @diademwom/theme-engine (Theme), ./card-glass
 * Notes: All CSS comes from the engine, which writes only validated values, except the card properties, which
 *        card-glass.ts builds from validated token values (numbers, a unit and fixed keywords). A theme without a
 *        "mode" modifier has one look, so system mode is simply its default rule.
 */
import type { Theme } from "@diademwom/theme-engine";
import { cardDeclarations } from "./card-glass.js";
import type { DashboardTokens } from "./theme-contract.js";

export const SYSTEM_MODE = "system";

/** Selector for variants a given output doesn't want; those rules are dropped before the CSS is used. */
const UNUSED = ":root[data-calomir-unused]";

/** Removes the rules written for UNUSED. Engine CSS is flat rules whose values never contain braces. */
function withoutUnused(css: string): string {
  // Top-level blocks are rules, or @media blocks holding rules (a narrow backdrop): keep the @media around what's
  // left of its rules, so a phone's backdrop never applies everywhere. Engine CSS never has braces in values.
  const kept: string[] = [];
  let at = 0;
  for (let open = css.indexOf("{", at); open !== -1; open = css.indexOf("{", at)) {
    const head = css.slice(at, open).trim();
    if (head.startsWith("@media")) {
      let depth = 1;
      let end = open + 1;
      for (; end < css.length && depth > 0; end += 1) {
        depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0;
      }
      const inner = withoutUnused(css.slice(open + 1, end - 1));
      if (inner !== "") {
        kept.push(`${head} {\n${inner}}\n`);
      }
      at = end;
    } else {
      const close = css.indexOf("}", open);
      if (head !== UNUSED) {
        kept.push(`${head} {${css.slice(open + 1, close)}}\n`);
      }
      at = close + 1;
    }
  }
  return kept.join("");
}

/** The modes ("dark", "light", ...) the theme defines, in its own order; empty if it has only one look. */
export function themeModes(theme: Theme<DashboardTokens>): string[] {
  return [...(theme.modifiers.find((modifier) => modifier.name === "mode")?.contexts ?? [])];
}

/** One rule of card properties for a variant (input), under `selector`. */
function cardRule(theme: Theme<DashboardTokens>, selector: string, input: Readonly<Record<string, string>>): string {
  return `${selector} {\n${cardDeclarations(theme, input)}}\n`;
}

/** The card rules matching the engine's default selectors: [data-theme] for the default, then one per mode. */
function cardRules(theme: Theme<DashboardTokens>): string {
  const own = `[data-theme="${theme.name}"]`;
  const rules = [cardRule(theme, own, theme.variant().input)];
  for (const mode of themeModes(theme)) {
    rules.push(cardRule(theme, `${own}[data-mode="${mode}"]`, { mode }));
  }
  return rules.join("");
}

/** The theme's full CSS: default rule, one rule per mode, and system mode via media queries. */
export function themeCss(theme: Theme<DashboardTokens>): string {
  const parts = [theme.toCss(), cardRules(theme)];
  for (const mode of themeModes(theme).filter((candidate) => candidate === "dark" || candidate === "light")) {
    const rules = withoutUnused(theme.toCss({
      selector: (variant, name) => (variant.input["mode"] === mode ? `[data-theme="${name}"][data-mode="${SYSTEM_MODE}"]` : UNUSED),
    }));
    const cards = cardRule(theme, `[data-theme="${theme.name}"][data-mode="${SYSTEM_MODE}"]`, { mode });
    parts.push(`@media (prefers-color-scheme: ${mode}) {\n${rules}${cards}}\n`);
  }
  return parts.join("\n");
}

/**
 * CSS that applies the theme inside any element with data-theme-preview="<name>" (and data-mode for a mode), so an
 * admin can see a theme before installing it without changing the page around it.
 */
export function previewCss(theme: Theme<DashboardTokens>, name: string): string {
  // With a selector the engine writes one rule per variant; the default variant also styles a preview with no mode.
  const selector = (variant: { readonly input: Readonly<Record<string, string>>; readonly isDefault: boolean }): string => {
    const scoped = `[data-theme-preview="${name}"]`;
    const withMode = variant.input["mode"] === undefined ? scoped : `${scoped}[data-mode="${variant.input["mode"]}"]`;
    return variant.isDefault ? `${scoped}, ${withMode}` : withMode;
  };
  const cards = theme.variants.map((variant) => cardRule(theme, selector(variant), variant.input)).join("");
  return `${theme.toCss({ selector })}${cards}`;
}
