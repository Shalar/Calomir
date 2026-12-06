/**
 * Purpose: The theme builder's list of tokens: every token in Calomir's theme contract, with how to edit it.
 * Responsibilities: Give each token path its kind, its group in the builder (as in docs/themes.md), its choices for
 *                   choice tokens, and whether a theme may leave it out.
 * Public APIs: BUILDER_TOKENS, BUILDER_GROUPS, BuilderToken, BuilderTokenKind, BuilderGroup
 * Dependencies: none
 * Notes: test/unit/theme-builder.test.ts keeps these paths equal to src/themes/theme-contract.ts. Optional tokens
 *        (the backdrop, theme icon and cards) are only written when the theme sets them; the backdrop and icon are
 *        edited in their own sections, the cards with the ordinary fields.
 */

export type BuilderTokenKind = "color" | "dimension" | "shadow" | "choice" | "angle" | "gradient" | "image" | "position";
export type BuilderGroup = "surfaces" | "text" | "accent" | "status" | "shape" | "cards" | "browser" | "backdrop" | "icon";

export interface BuilderToken {
  readonly path: string;
  readonly kind: BuilderTokenKind;
  readonly group: BuilderGroup;
  /** The allowed values of a choice token. */
  readonly choices?: readonly string[];
  /** Comes from the hidden base when a theme leaves it out. */
  readonly optional?: boolean;
}

export const BUILDER_GROUPS: readonly BuilderGroup[] = ["surfaces", "text", "accent", "status", "shape", "cards", "browser", "backdrop", "icon"];

const color = (path: string, group: BuilderGroup): BuilderToken => ({ path, kind: "color", group });

export const BUILDER_TOKENS: readonly BuilderToken[] = [
  color("color.background", "surfaces"),
  color("color.surface", "surfaces"),
  color("color.surface-strong", "surfaces"),
  color("color.surface-raised", "surfaces"),
  color("color.border-subtle", "surfaces"),
  color("color.border-strong", "surfaces"),
  color("color.overlay", "surfaces"),
  color("color.text-primary", "text"),
  color("color.text-secondary", "text"),
  color("color.text-muted", "text"),
  color("color.accent", "accent"),
  color("color.accent-soft", "accent"),
  color("color.on-accent", "accent"),
  color("color.focus", "accent"),
  color("color.danger", "status"),
  color("color.danger-soft", "status"),
  { ...color("color.on-danger", "status"), optional: true },
  color("color.warning", "status"),
  color("color.warning-soft", "status"),
  color("color.success", "status"),
  color("color.success-soft", "status"),
  color("color.info", "status"),
  color("color.info-soft", "status"),
  { path: "shadow.raised", kind: "shadow", group: "shape" },
  { path: "radius.card", kind: "dimension", group: "shape" },
  { path: "radius.control", kind: "dimension", group: "shape" },
  { path: "scheme", kind: "choice", group: "browser", choices: ["dark", "light"] },
  { path: "brand.logo", kind: "choice", group: "browser", choices: ["color", "light", "dark"] },
  { path: "backdrop.gradient", kind: "gradient", group: "backdrop", optional: true },
  { path: "backdrop.gradient-shape", kind: "choice", group: "backdrop", choices: ["linear", "radial"], optional: true },
  { path: "backdrop.gradient-angle", kind: "angle", group: "backdrop", optional: true },
  { path: "backdrop.image", kind: "image", group: "backdrop", choices: ["none", "backdrop", "backdrop-dark", "backdrop-light"], optional: true },
  { path: "backdrop.focus", kind: "position", group: "backdrop", optional: true },
  { path: "backdrop.narrow-image", kind: "image", group: "backdrop", choices: ["none", "backdrop-narrow", "backdrop-narrow-dark", "backdrop-narrow-light"], optional: true },
  { path: "backdrop.layout", kind: "choice", group: "backdrop", choices: ["cover", "contain", "tile"], optional: true },
  { path: "backdrop.tile-size", kind: "dimension", group: "backdrop", optional: true },
  { path: "brand.icon", kind: "image", group: "icon", choices: ["none", "icon", "icon-dark", "icon-light"], optional: true },
  { path: "card.glass", kind: "choice", group: "cards", choices: ["solid", "tinted", "frosted"], optional: true },
  { path: "card.glass-opacity", kind: "choice", group: "cards", choices: ["60", "65", "70", "75", "80", "85", "90", "95", "100"], optional: true },
  { path: "card.glass-blur", kind: "dimension", group: "cards", optional: true },
];
