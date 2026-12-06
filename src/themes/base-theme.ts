/**
 * Purpose: The hidden base every theme extends, so themes may leave out the tokens added after they were written.
 * Responsibilities: Build the base from the built-in theme's own base set (one look, no modes) plus neutral values for
 *                   danger buttons' text (color.on-accent), the backdrop, theme icon and cards: a flat gradient
 *                   (centred, with no separate narrow backdrop) in the theme's background colour, no image, no
 *                   icon, solid cards (85% and a 20px blur when a visitor picks glass).
 * Public APIs: BASE_THEME, baseTheme, OPTIONAL_TOKENS
 * Dependencies: none (works on the parsed built-in document)
 * Notes: The base has no "mode" modifier, so a theme without modes stays a single look and a theme with modes keeps
 *        its own. The gradient's stops are aliases of color.background, so they follow each theme and mode. Adding a
 *        token to the contract needs a value here (or in every theme) or installed themes stop loading.
 */

/** The base's name: a valid engine name that ThemeCatalog never lists or selects. */
export const BASE_THEME = "calomir-base";

/** The values a theme gets for the tokens it doesn't set (DTCG, as a theme would write them). */
const DEFAULTS = {
  // Danger buttons' text: the accent's, unless a theme's danger colour needs another (a bright one, in dark modes).
  color: {
    "on-danger": { $type: "color", $value: "{color.on-accent}" },
  },
  backdrop: {
    gradient: { $type: "gradient", $value: [{ color: "{color.background}", position: 0 }, { color: "{color.background}", position: 1 }] },
    "gradient-shape": { $type: "string", $value: "linear" },
    "gradient-angle": { $type: "number", $value: 180 },
    image: { $type: "string", $value: "none" },
    layout: { $type: "string", $value: "cover" },
    // The centre stays in view, and phones get the same backdrop.
    focus: { $type: "string", $value: "50% 50%" },
    "narrow-image": { $type: "string", $value: "none" },
    "tile-size": { $type: "dimension", $value: { value: 0, unit: "px" } },
  },
  brand: {
    icon: { $type: "string", $value: "none" },
  },
  // Solid cards unless a theme asks for glass; the opacity and blur are what glass uses when it's chosen.
  card: {
    glass: { $type: "string", $value: "solid" },
    "glass-opacity": { $type: "string", $value: "85" },
    "glass-blur": { $type: "dimension", $value: { value: 20, unit: "px" } },
  },
} as const;

/** The tokens a theme may leave out (they come from the base); every other contract token is still required. */
export const OPTIONAL_TOKENS: ReadonlySet<string> = new Set(
  Object.entries(DEFAULTS).flatMap(([group, tokens]) => Object.keys(tokens).map((name) => `${group}.${name}`)),
);

interface ResolverDocument {
  readonly sets: Record<string, { readonly sources: readonly unknown[] }>;
  readonly resolutionOrder: readonly { readonly $ref: string }[];
  readonly [key: string]: unknown;
}

function isResolverDocument(value: unknown): value is ResolverDocument {
  if (typeof value !== "object" || value === null || !("sets" in value) || !("resolutionOrder" in value)) {
    return false;
  }
  const { sets, resolutionOrder } = value;
  return typeof sets === "object" && sets !== null && Array.isArray(resolutionOrder);
}

/** The built-in document's sets, without its modifiers, plus the defaults. */
export function baseTheme(builtin: unknown): unknown {
  if (!isResolverDocument(builtin)) {
    throw new Error("The built-in theme isn't a resolver document.");
  }
  const sets: Record<string, { readonly sources: readonly unknown[] }> = {};
  for (const [name, set] of Object.entries(builtin.sets)) {
    sets[name] = { ...set, sources: [...set.sources] };
  }
  const order = builtin.resolutionOrder.filter((entry) => entry.$ref.startsWith("#/sets/"));
  const last = order.at(-1)?.$ref.slice("#/sets/".length);
  const target = last === undefined ? undefined : sets[last];
  if (target === undefined || last === undefined) {
    throw new Error("The built-in theme has no token set.");
  }
  sets[last] = { ...target, sources: [...target.sources, structuredClone(DEFAULTS)] };
  return { version: builtin["version"], name: "Calomir base", sets, resolutionOrder: order };
}
