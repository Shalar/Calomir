/**
 * Purpose: Reads a loaded theme into the builder's value format, so the builder can start from any theme.
 * Responsibilities: Resolve every token in each mode and convert engine values (colours in any space to sRGB hex,
 *                   sizes, shadows, gradients, angles, choices, images to their file stem), and list the theme's own
 *                   image files.
 * Public APIs: readBuilderValues
 * Dependencies: @diademwom/theme-engine (value classes), ./builder-values, ./theme-css
 * Notes: Uses resolved values, so it works however the theme's JSON was written (aliases, sets, inheritance).
 *        Images inherited from the hidden base aren't listed: the base has none.
 */
import { AngleValue, ColorValue, DimensionValue, GradientValue, ImageValue, PositionValue, ShadowValue, imageFile, type Theme, type TokenValue } from "@diademwom/theme-engine";
import type { BuilderDimension, BuilderImageFile, BuilderValue, BuilderValues } from "./builder-values.js";
import type { DashboardTokens } from "./theme-contract.js";
import { themeModes } from "./theme-css.js";

function dimension(value: DimensionValue): BuilderDimension {
  return { value: value.value, unit: value.unit };
}

function convert(value: TokenValue): BuilderValue {
  if (value instanceof ColorValue) {
    return value.toHex();
  }
  if (value instanceof DimensionValue) {
    return dimension(value);
  }
  if (value instanceof ShadowValue) {
    return value.layers.map((layer) => ({
      color: layer.color.toHex(), offsetX: dimension(layer.offsetX), offsetY: dimension(layer.offsetY), blur: dimension(layer.blur), spread: dimension(layer.spread), inset: layer.inset,
    }));
  }
  if (value instanceof GradientValue) {
    return value.stops.map((stop) => ({ color: stop.color.toHex(), position: stop.position }));
  }
  if (value instanceof AngleValue) {
    return value.toJSON();
  }
  if (value instanceof ImageValue) {
    return value.slot === null ? "none" : imageFile(value.slot, value.mode);
  }
  if (value instanceof PositionValue) {
    return value.toCss();
  }
  if (typeof value === "string") {
    return value;
  }
  throw new Error("A theme token has a kind the builder doesn't know.");
}

/** The theme's values per mode (["default"] for a single look) and its own image files. */
export function readBuilderValues(theme: Theme<DashboardTokens>, displayName: string, imageUrl: (name: string) => string): BuilderValues {
  const modes = themeModes(theme);
  const values: Record<string, Record<string, BuilderValue>> = {};
  const images: Partial<Record<BuilderImageFile, string>> = {};
  for (const mode of modes.length === 0 ? ["default"] : modes) {
    const resolved: Readonly<Record<string, TokenValue>> = theme.resolve(mode === "default" ? {} : { mode });
    const own: Record<string, BuilderValue> = {};
    for (const [path, value] of Object.entries(resolved)) {
      own[path] = convert(value);
      if (value instanceof ImageValue && value.slot !== null && value.name !== null && value.owner === theme.name) {
        images[imageFile(value.slot, value.mode) as BuilderImageFile] = imageUrl(value.name);
      }
    }
    values[mode] = own;
  }
  return { displayName, modes: modes.length === 0 ? ["default"] : modes, values, images };
}
