/**
 * Purpose: The theme builder's model: a theme as values per mode, and the design-token document written from it.
 * Responsibilities: Start from a theme's values (GET /api/admin/themes/:name/values), change one value, switch between
 *                   dark-and-light and one look, decide which optional tokens the theme sets itself, write the DTCG
 *                   resolver document the server checks and installs, and convert colours between hex and DTCG.
 * Public APIs: BuilderTheme, fromValues, withValue, withModes, toDocument, isOptionalSet, splitHex, joinHex,
 *              hexToDtcg, asText, plainGradient, isPlainGradient, ONE_LOOK
 * Dependencies: ../../../../src/themes/builder-values, ./builder-tokens
 * Notes: No React. The document has the same shape as the built-in theme: a "base" set with the first mode's values
 *        and a "mode" modifier whose light context holds only what differs. Optional tokens (backdrop, theme icon, cards)
 *        are written only when they differ from what the hidden base would give, so a theme stays as small as it can.
 */
import type { BuilderDimension, BuilderGradientStop, BuilderShadowLayer, BuilderValue, BuilderValues } from "../../../../src/themes/builder-values.js";
import { BUILDER_TOKENS, type BuilderToken } from "./builder-tokens.js";

/** The single mode of a theme with one look. */
export const ONE_LOOK = "default";

export interface BuilderTheme {
  readonly displayName: string;
  /** ["dark", "light"], or [ONE_LOOK] for a single look. */
  readonly modes: readonly string[];
  readonly values: Readonly<Record<string, Readonly<Record<string, BuilderValue>>>>;
}

const BACKGROUND = "{color.background}";

/** The flat backdrop: a gradient that follows the page background colour. */
export function plainGradient(): readonly BuilderGradientStop[] {
  return [{ color: BACKGROUND, position: 0 }, { color: BACKGROUND, position: 1 }];
}

/** Whether gradient stops draw only the page background colour (`background`, a hex colour). */
export function isPlainGradient(stops: BuilderValue | undefined, background: BuilderValue | undefined): boolean {
  if (!Array.isArray(stops)) {
    return true;
  }
  return (stops as readonly BuilderGradientStop[]).every((stop) => stop.color === BACKGROUND || (typeof background === "string" && stop.color.toLowerCase() === background.toLowerCase()));
}

/** A builder theme from a theme's values; one look stays one look, and a theme's modes are kept. */
export function fromValues(source: BuilderValues, displayName: string): BuilderTheme {
  const modes = source.modes.includes("dark") && source.modes.includes("light") ? ["dark", "light"] : [source.modes[0] ?? ONE_LOOK];
  const values: Record<string, Record<string, BuilderValue>> = {};
  for (const mode of modes) {
    const own = { ...(source.values[mode] ?? {}) };
    // A flat backdrop follows the background colour, so changing that colour keeps it flat.
    if (isPlainGradient(own["backdrop.gradient"], own["color.background"])) {
      own["backdrop.gradient"] = plainGradient();
    }
    values[mode] = own;
  }
  return { displayName, modes, values };
}

export function withValue(theme: BuilderTheme, mode: string, path: string, value: BuilderValue): BuilderTheme {
  return { ...theme, values: { ...theme.values, [mode]: { ...(theme.values[mode] ?? {}), [path]: value } } };
}

/** Switches to dark and light (the one look becomes both, to edit apart) or to one look (the first mode's values). */
export function withModes(theme: BuilderTheme, twoModes: boolean): BuilderTheme {
  const first = theme.values[theme.modes[0] ?? ONE_LOOK] ?? {};
  if (twoModes) {
    return theme.modes.length === 2 ? theme : { ...theme, modes: ["dark", "light"], values: { dark: { ...first }, light: { ...first } } };
  }
  return theme.modes.length === 1 ? theme : { ...theme, modes: [ONE_LOOK], values: { [ONE_LOOK]: { ...first } } };
}

/** What the hidden base gives an optional token. */
function baseValue(path: string): BuilderValue | undefined {
  switch (path) {
    case "backdrop.gradient": return plainGradient();
    case "backdrop.gradient-shape": return "linear";
    case "backdrop.gradient-angle": return 180;
    case "backdrop.image": return "none";
    case "backdrop.focus": return "50% 50%";
    case "backdrop.narrow-image": return "none";
    case "backdrop.layout": return "cover";
    case "backdrop.tile-size": return { value: 0, unit: "px" };
    case "brand.icon": return "none";
    case "card.glass": return "solid";
    case "card.glass-opacity": return "85";
    case "card.glass-blur": return { value: 20, unit: "px" };
    default: return undefined;
  }
}

/** Whether the theme sets an optional token itself in any mode (it differs from the base's value). */
export function isOptionalSet(theme: BuilderTheme, path: string): boolean {
  return theme.modes.some((mode) => {
    const values = theme.values[mode] ?? {};
    const value = values[path];
    if (path === "backdrop.gradient") {
      return !isPlainGradient(value, values["color.background"]);
    }
    return value !== undefined && JSON.stringify(value) !== JSON.stringify(baseValue(path));
  });
}

/** `#rrggbb` and an opacity from 0 to 1, from `#rrggbb` or `#rrggbbaa`. */
export function splitHex(hex: string): { readonly rgb: string; readonly alpha: number } {
  const clean = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex) ? hex.toLowerCase() : "#000000";
  const alpha = clean.length === 9 ? parseInt(clean.slice(7, 9), 16) / 255 : 1;
  return { rgb: clean.slice(0, 7), alpha };
}

/** `#rrggbb`, or `#rrggbbaa` when not opaque. */
export function joinHex(rgb: string, alpha: number): string {
  const opacity = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return opacity === 255 ? rgb.toLowerCase() : `${rgb.toLowerCase()}${opacity.toString(16).padStart(2, "0")}`;
}

/** A colour, choice or image value as text ("" for anything else). */
export function asText(value: BuilderValue | undefined): string {
  return typeof value === "string" ? value : "";
}

const round = (value: number): number => Math.round(value * 10000) / 10000;

/** The DTCG colour object for a hex colour. */
export function hexToDtcg(hex: string): { readonly colorSpace: "srgb"; readonly components: readonly number[]; readonly alpha: number } {
  const { rgb, alpha } = splitHex(hex);
  const components = [1, 3, 5].map((start) => round(parseInt(rgb.slice(start, start + 2), 16) / 255));
  return { colorSpace: "srgb", components, alpha: round(alpha) };
}

function dimensionJson(value: BuilderDimension): BuilderDimension {
  return { value: value.value, unit: value.unit };
}

/** One token as DTCG: its $type and $value. */
function tokenJson(token: BuilderToken, value: BuilderValue): { readonly $type: string; readonly $value: unknown } {
  switch (token.kind) {
    case "color":
      return { $type: "color", $value: hexToDtcg(asText(value)) };
    case "dimension":
      return { $type: "dimension", $value: dimensionJson(value as BuilderDimension) };
    case "shadow": {
      const layers = (value as readonly BuilderShadowLayer[]).map((layer) => ({
        color: hexToDtcg(layer.color), offsetX: dimensionJson(layer.offsetX), offsetY: dimensionJson(layer.offsetY),
        blur: dimensionJson(layer.blur), spread: dimensionJson(layer.spread), ...(layer.inset ? { inset: true } : {}),
      }));
      return { $type: "shadow", $value: layers.length === 1 ? layers[0] : layers };
    }
    case "gradient":
      return { $type: "gradient", $value: (value as readonly BuilderGradientStop[]).map((stop) => ({ color: stop.color.startsWith("{") ? stop.color : hexToDtcg(stop.color), position: stop.position })) };
    case "angle":
      return { $type: "number", $value: Number(value) };
    case "choice":
    case "image":
    case "position":
      return { $type: "string", $value: asText(value) };
  }
}

/** Nests `{ "color.surface": token }` as `{ color: { surface: token } }`. */
function tree(entries: readonly (readonly [string, unknown])[]): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [path, value] of entries) {
    const parts = path.split(".");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const next = node[part];
      const child: Record<string, unknown> = typeof next === "object" && next !== null ? (next as Record<string, unknown>) : {};
      node[part] = child;
      node = child;
    }
    node[parts[parts.length - 1] ?? path] = value;
  }
  return root;
}

/** The DTCG resolver document for the theme, as the server checks and installs it. */
export function toDocument(theme: BuilderTheme): unknown {
  const tokens = BUILDER_TOKENS.filter((token) => token.optional !== true || isOptionalSet(theme, token.path));
  const first = theme.modes[0] ?? ONE_LOOK;
  const firstValues = theme.values[first] ?? {};
  const entries = (values: Readonly<Record<string, BuilderValue>>, only?: Readonly<Record<string, BuilderValue>>): [string, unknown][] => tokens
    .flatMap((token): [string, unknown][] => {
      const value = values[token.path];
      return value === undefined || (only !== undefined && JSON.stringify(value) === JSON.stringify(only[token.path])) ? [] : [[token.path, tokenJson(token, value)]];
    });
  const base = { version: "2025.10", name: theme.displayName, sets: { base: { sources: [tree(entries(firstValues))] } } };
  if (theme.modes.length === 1) {
    return { ...base, resolutionOrder: [{ $ref: "#/sets/base" }] };
  }
  const contexts: Record<string, unknown[]> = {};
  for (const mode of theme.modes) {
    const differences = mode === first ? [] : entries(theme.values[mode] ?? {}, firstValues);
    contexts[mode] = differences.length === 0 ? [] : [tree(differences)];
  }
  return { ...base, modifiers: { mode: { default: first, contexts } }, resolutionOrder: [{ $ref: "#/sets/base" }, { $ref: "#/modifiers/mode" }] };
}
