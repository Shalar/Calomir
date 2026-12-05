/**
 * Purpose: Glass cards: how a theme's card tokens become CSS, and the readability check glass needs.
 * Responsibilities: Write the card custom properties for one variant of a theme (styles.css combines them with the
 *                   visitor's own choice); report each mode's card defaults for the Appearance page; and check that
 *                   text stays readable on a translucent card laid over the backdrop gradient.
 * Public APIs: cardDeclarations, cardDefaults, glassContrastProblems, CardDefaults, GLASS_MIN_CONTRAST, CARD_CHOICES,
 *              CardChoice, CARD_OPACITY_CHOICES, isCardOpacity
 * Dependencies: @diademwom/theme-engine (Theme, ColorValue, DimensionValue, GradientValue), ./theme-contract
 * Notes: The engine doesn't write ID tokens to CSS, so card.glass and card.glass-opacity are turned into numbers
 *        here; card.glass-blur is a dimension and only ever written through its validated number and unit. A card's
 *        fill is color-mix(in srgb, surface <opacity>, transparent) in styles.css, so the check composites the same
 *        way. A backdrop image can't be checked (its pixels are unknown): that's why opacity can't go below 60%.
 */
import { ColorValue, DimensionValue, GradientValue, type Theme } from "@diademwom/theme-engine";
import { CARD_GLASS_MODES, CARD_OPACITY_STEPS, type CardGlassMode, type DashboardTokens } from "./theme-contract.js";

/** A visitor's card choice: the theme's own, or one of the glass modes for every theme. */
export const CARD_CHOICES = ["theme", ...CARD_GLASS_MODES] as const;
export type CardChoice = (typeof CARD_CHOICES)[number];

/** The opacities a visitor can pick for glass cards, in percent (the same steps themes use). */
export const CARD_OPACITY_CHOICES: readonly number[] = CARD_OPACITY_STEPS.map(Number);

export function isCardOpacity(value: unknown): value is number {
  return typeof value === "number" && CARD_OPACITY_CHOICES.includes(value);
}

/** WCAG AA for normal text, as Calomir's contract asks of text on surfaces. */
export const GLASS_MIN_CONTRAST = 4.5;

/** The text tokens a card shows, all of which must stay readable on glass. */
const CARD_TEXT = ["color.text-primary", "color.text-secondary", "color.text-muted"] as const;

type Tokens = ReturnType<Theme<DashboardTokens>["resolve"]>;

/** A theme mode's card defaults, for the Appearance page's "Theme default" label. */
export interface CardDefaults {
  readonly glass: CardGlassMode;
  /** Percent, 60 to 100. */
  readonly opacity: number;
}

function glassOf(tokens: Tokens): CardGlassMode {
  const value: unknown = tokens["card.glass"];
  return CARD_GLASS_MODES.find((mode) => mode === value) ?? "solid";
}

function opacityOf(tokens: Tokens): number {
  const value: unknown = tokens["card.glass-opacity"];
  const step = CARD_OPACITY_STEPS.find((candidate) => candidate === value) ?? "85";
  return Number(step);
}

/** The blur as CSS, from the engine's validated number and unit only; anything odd gives no blur. */
function blurOf(tokens: Tokens): string {
  const value: unknown = tokens["card.glass-blur"];
  if (!(value instanceof DimensionValue) || !Number.isFinite(value.value) || value.value < 0 || value.value > 100) {
    return "0px";
  }
  return `${String(value.value)}${value.unit}`;
}

/**
 * The card custom properties for one variant: whether the theme's cards are glass, their opacity, the backdrop
 * filter frosted glass uses ("none" otherwise, so a solid or tinted card never becomes a containing block), and
 * whether to draw the frosted top-edge highlight. styles.css turns these, and the visitor's choice, into
 * --card-opacity, --card-blur and the card's background.
 */
export function cardDeclarations(theme: Theme<DashboardTokens>, input: Readonly<Record<string, string>>): string {
  const tokens = theme.resolve(input);
  const glass = glassOf(tokens);
  const blur = blurOf(tokens);
  return [
    `--card-theme-glass: ${glass === "solid" ? "0" : "1"}`,
    `--card-theme-opacity: ${String(opacityOf(tokens) / 100)}`,
    `--card-theme-blur: ${glass === "frosted" ? blur : "0px"}`,
    `--card-theme-filter: ${glass === "frosted" ? `blur(${blur})` : "none"}`,
    `--card-theme-frost: ${glass === "frosted" ? "1" : "0"}`,
  ].map((declaration) => `  ${declaration};\n`).join("");
}

/** Each mode's card defaults ("default" for a theme without modes). */
export function cardDefaults(theme: Theme<DashboardTokens>, modes: readonly string[]): Readonly<Record<string, CardDefaults>> {
  const entries = (modes.length === 0 ? ["default"] : modes).map((mode) => {
    const tokens = theme.resolve(mode === "default" ? {} : { mode });
    return [mode, { glass: glassOf(tokens), opacity: opacityOf(tokens) }] as const;
  });
  return Object.fromEntries(entries);
}

/** `top` drawn over the opaque `bottom`, in gamma-encoded sRGB (as browsers composite). */
function over(top: ColorValue, bottom: ColorValue): ColorValue {
  if (top.alpha >= 1) {
    return top;
  }
  const t = top.toSrgb();
  const b = bottom.toSrgb();
  const a = top.alpha;
  return new ColorValue("srgb", [t[0] * a + b[0] * (1 - a), t[1] * a + b[1] * (1 - a), t[2] * a + b[2] * (1 - a)]);
}

function contrast(a: ColorValue, b: ColorValue): number {
  const [high, low] = [a.luminance(), b.luminance()].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** What shows behind a card: the page background, and each backdrop gradient stop laid over it. */
function underlays(tokens: Tokens): ColorValue[] {
  const background = over(tokens["color.background"], new ColorValue("srgb", [0, 0, 0]));
  const gradient: unknown = tokens["backdrop.gradient"];
  const stops = gradient instanceof GradientValue ? gradient.stops.map((stop) => over(stop.color, background)) : [];
  return [background, ...stops];
}

/**
 * For every mode whose cards are glass: each card text colour on the translucent card, laid over the page background
 * and every backdrop gradient stop, must reach GLASS_MIN_CONTRAST. Returns one problem per failing mode and text.
 */
export function glassContrastProblems(theme: Theme<DashboardTokens>): { readonly message: string; readonly tokenPath: string; readonly variant: string }[] {
  const problems: { readonly message: string; readonly tokenPath: string; readonly variant: string }[] = [];
  for (const variant of theme.variants) {
    const tokens = theme.resolve(variant.input);
    if (glassOf(tokens) === "solid") {
      continue;
    }
    const opacity = opacityOf(tokens) / 100;
    const surface = tokens["color.surface"];
    // color-mix(in srgb, surface p%, transparent) keeps the colour and scales its alpha.
    const fill = new ColorValue("srgb", surface.toSrgb(), surface.alpha * opacity);
    const cards = underlays(tokens).map((under) => over(fill, under));
    for (const path of CARD_TEXT) {
      const lowest = Math.min(...cards.map((card) => contrast(over(tokens[path], card), card)));
      if (lowest < GLASS_MIN_CONTRAST) {
        problems.push({
          tokenPath: "card.glass-opacity",
          variant: variant.id,
          message: `${path} on a ${String(Math.round(opacity * 100))}% glass card over the backdrop has a contrast ratio of ${lowest.toFixed(2)}:1 in variant "${variant.id}"; the minimum is ${String(GLASS_MIN_CONTRAST)}:1. Raise card.glass-opacity or change the colours.`,
        });
      }
    }
  }
  return problems;
}
