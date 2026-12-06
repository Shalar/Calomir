/**
 * Purpose: The theme builder's simple value format, shared by the server (which reads themes into it) and the browser
 *          (which edits it and writes a theme document from it).
 * Responsibilities: Declare the value shapes per token kind and the response of GET /api/admin/themes/:name/values.
 * Public APIs: BuilderValue, BuilderColor, BuilderDimension, BuilderShadowLayer, BuilderGradientStop, BuilderValues,
 *              BUILDER_IMAGE_FILES, BuilderImageFile
 * Dependencies: none (dependency-free, safe for the browser bundle)
 * Notes: Colours are sRGB hex (#rrggbb or #rrggbbaa); the server converts any colour space with the engine. Gradient
 *        stops may also be an alias of a colour token ("{color.accent}"). Images are named by their bundle file stem.
 */

/** `#rrggbb` or `#rrggbbaa`. */
export type BuilderColor = string;

export interface BuilderDimension {
  readonly value: number;
  readonly unit: "px" | "rem" | "em";
}

export interface BuilderShadowLayer {
  readonly color: BuilderColor;
  readonly offsetX: BuilderDimension;
  readonly offsetY: BuilderDimension;
  readonly blur: BuilderDimension;
  readonly spread: BuilderDimension;
  readonly inset: boolean;
}

export interface BuilderGradientStop {
  /** A hex colour, or an alias of a colour token such as "{color.background}". */
  readonly color: string;
  readonly position: number;
}

/** The bundle files a theme can carry (theme-engine 0.5.0), without their extension. */
export const BUILDER_IMAGE_FILES = [
  "backdrop", "backdrop-dark", "backdrop-light", "icon", "icon-dark", "icon-light", "backdrop-narrow", "backdrop-narrow-dark", "backdrop-narrow-light",
] as const;
export type BuilderImageFile = (typeof BUILDER_IMAGE_FILES)[number];

/**
 * One token's value: a colour (hex), a size, shadow layers, a choice (string), an angle (number), gradient stops,
 * an image file stem / "none", or a position ("70% 30%"; both also strings).
 */
export type BuilderValue = BuilderColor | BuilderDimension | readonly BuilderShadowLayer[] | number | readonly BuilderGradientStop[];

/** A theme read for the builder: its name, modes and every token's value per mode, plus its own images. */
export interface BuilderValues {
  readonly displayName: string;
  /** The theme's modes; ["default"] for a theme with a single look. */
  readonly modes: readonly string[];
  readonly values: Readonly<Record<string, Readonly<Record<string, BuilderValue>>>>;
  /** The theme's own image files (stem → address on this server). */
  readonly images: Readonly<Partial<Record<BuilderImageFile, string>>>;
}
