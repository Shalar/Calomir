/**
 * Purpose: Contrast checks for the text Calomir draws on its soft and layered backgrounds, which the engine's
 *          contrast pairs can't judge: selected tabs, nav entries and pills (accent-soft), notes (the status -soft
 *          colours), hovers and code (surface-strong, surface-raised), and danger buttons.
 * Responsibilities: For every variant, composite each background (often translucent, like accent-soft) over what it
 *                   sits on, then require the text drawn on it to reach LAYERED_MIN_CONTRAST. One problem per
 *                   failing variant and pair.
 * Public APIs: layeredContrastProblems, LAYERED_PAIRS, LAYERED_MIN_CONTRAST
 * Dependencies: @diademwom/theme-engine (Theme, ColorValue), ./theme-contract
 * Notes: The engine treats a solid background's alpha as opaque, so a translucent accent-soft would be judged as the
 *        full accent; that's why these pairs are checked here instead. Keep LAYERED_PAIRS in step with styles.css
 *        and docs/themes.md.
 */
import { ColorValue, type Theme } from "@diademwom/theme-engine";
import type { DashboardTokens } from "./theme-contract.js";

/** WCAG AA for normal text, as for the contract's own pairs. */
export const LAYERED_MIN_CONTRAST = 4.5;

type ColorPath = "color.background" | "color.surface" | "color.surface-strong" | "color.surface-raised" | "color.text-primary" | "color.text-secondary"
  | "color.text-muted" | "color.accent-soft" | "color.on-danger" | "color.danger" | "color.danger-soft" | "color.warning-soft" | "color.success-soft"
  | "color.info-soft";

interface LayeredPair {
  readonly foreground: ColorPath;
  readonly background: ColorPath;
  /** What the background sits on (composited over color.background, itself over black). */
  readonly over: readonly ColorPath[];
  /** Where it's used, for the message. */
  readonly where: string;
}

export const LAYERED_PAIRS: readonly LayeredPair[] = [
  { foreground: "color.text-primary", background: "color.accent-soft", over: ["color.surface", "color.background"], where: "selected tabs, menu entries and pills" },
  { foreground: "color.text-primary", background: "color.surface-raised", over: ["color.background"], where: "the header bar and hovered tabs" },
  { foreground: "color.text-primary", background: "color.surface-strong", over: ["color.surface"], where: "hovered entries, code and highlighted rows" },
  { foreground: "color.text-secondary", background: "color.surface-strong", over: ["color.surface"], where: "hovered entries and highlighted rows" },
  { foreground: "color.text-muted", background: "color.surface-strong", over: ["color.surface"], where: "highlighted rows and widgets' items" },
  { foreground: "color.text-primary", background: "color.warning-soft", over: ["color.surface"], where: "warning notes" },
  { foreground: "color.text-primary", background: "color.danger-soft", over: ["color.surface"], where: "error notes" },
  { foreground: "color.text-primary", background: "color.success-soft", over: ["color.surface"], where: "success notes" },
  { foreground: "color.text-primary", background: "color.info-soft", over: ["color.surface"], where: "information notes" },
  { foreground: "color.on-danger", background: "color.danger", over: ["color.surface"], where: "danger buttons" },
];

type Tokens = ReturnType<Theme<DashboardTokens>["resolve"]>;

/** `top` drawn over the opaque `bottom`, in gamma-encoded sRGB (as browsers composite). */
function over(top: ColorValue, bottom: ColorValue): ColorValue {
  if (top.alpha >= 1) {
    return new ColorValue("srgb", top.toSrgb());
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

function colorOf(tokens: Tokens, path: ColorPath): ColorValue | undefined {
  const value: unknown = tokens[path];
  return value instanceof ColorValue ? value : undefined;
}

/** The colour `path` shows as: composited down through color.background onto black. */
function opaque(tokens: Tokens, path: ColorPath): ColorValue | undefined {
  const black = new ColorValue("srgb", [0, 0, 0]);
  const background = colorOf(tokens, "color.background");
  const page = background === undefined ? black : over(background, black);
  const color = colorOf(tokens, path);
  return color === undefined ? undefined : path === "color.background" ? page : over(color, page);
}

export function layeredContrastProblems(theme: Theme<DashboardTokens>): { readonly message: string; readonly tokenPath: string; readonly variant: string }[] {
  const problems: { readonly message: string; readonly tokenPath: string; readonly variant: string }[] = [];
  for (const variant of theme.variants) {
    const tokens = theme.resolve(variant.input);
    for (const pair of LAYERED_PAIRS) {
      const text = colorOf(tokens, pair.foreground);
      const background = colorOf(tokens, pair.background);
      if (text === undefined || background === undefined) {
        continue;
      }
      const ratios = pair.over.flatMap((base) => {
        const under = opaque(tokens, base);
        if (under === undefined) {
          return [];
        }
        const fill = over(background, under);
        return [contrast(over(text, fill), fill)];
      });
      const lowest = Math.min(...ratios);
      if (ratios.length > 0 && lowest < LAYERED_MIN_CONTRAST) {
        problems.push({
          tokenPath: pair.foreground,
          variant: variant.id,
          message: `${pair.foreground} on ${pair.background} (${pair.where}) has a contrast ratio of ${(Math.floor(lowest * 100) / 100).toFixed(2)}:1 in variant "${variant.id}"; the minimum is ${String(LAYERED_MIN_CONTRAST)}:1.`,
        });
      }
    }
  }
  return problems;
}
