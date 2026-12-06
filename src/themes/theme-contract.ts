/**
 * Purpose: The allowlist of theme tokens the dashboard reads, shared by server and browser.
 * Responsibilities: Declare every token, its type, the contrast pairs a theme must pass, and the color scheme token.
 * Public APIs: themeContract, DashboardTokens, THEME_MODES, ThemeMode, CARD_GLASS_MODES, CardGlassMode, CARD_OPACITY_STEPS,
 *              CardOpacityStep
 * Dependencies: @diademwom/theme-engine/runtime (no parser, safe for the browser bundle)
 * Notes: Token names come from the built-in theme's light and dark palettes (kebab-case, as the engine requires). Adding a token makes every installed
 *        theme provide it, so add tokens deliberately.
 */
import { defineContract, token, type ContractTokens } from "@diademwom/theme-engine/runtime";

export const THEME_MODES = ["dark", "light"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

/** How cards are drawn over the backdrop: opaque, a translucent tint, or a translucent tint over a blur. */
export const CARD_GLASS_MODES = ["solid", "tinted", "frosted"] as const;
export type CardGlassMode = (typeof CARD_GLASS_MODES)[number];

/**
 * A glass card's opacity in percent, as a choice of steps (themes published before the engine had number tokens
 * write it as a string, "85"). 60% is the floor so text stays readable over a busy backdrop image, which no check
 * can see.
 */
export const CARD_OPACITY_STEPS = ["60", "65", "70", "75", "80", "85", "90", "95", "100"] as const;
export type CardOpacityStep = (typeof CARD_OPACITY_STEPS)[number];

export const themeContract = defineContract(
  {
    "color.background": token.color(),
    "color.surface": token.color(),
    "color.surface-strong": token.color(),
    "color.surface-raised": token.color(),
    "color.border-subtle": token.color(),
    "color.border-strong": token.color(),
    "color.text-primary": token.color(),
    "color.text-secondary": token.color(),
    "color.text-muted": token.color(),
    "color.accent": token.color(),
    "color.accent-soft": token.color(),
    "color.on-accent": token.color(),
    // Text on danger buttons; optional (the base makes it color.on-accent).
    "color.on-danger": token.color(),
    "color.focus": token.color(),
    "color.overlay": token.color(),
    "color.danger": token.color(),
    "color.danger-soft": token.color(),
    "color.warning": token.color(),
    "color.warning-soft": token.color(),
    "color.success": token.color(),
    "color.success-soft": token.color(),
    "color.info": token.color(),
    "color.info-soft": token.color(),
    "shadow.raised": token.shadow(),
    "radius.card": token.dimension(),
    "radius.control": token.dimension(),
    scheme: token.id(["light", "dark"]),
    "brand.logo": token.id(["color", "light", "dark"]),
    "backdrop.gradient": token.gradient({ shape: "backdrop.gradient-shape", angle: "backdrop.gradient-angle" }),
    "backdrop.gradient-shape": token.id(["linear", "radial"]),
    "backdrop.gradient-angle": token.angle(),
    "backdrop.image": token.image("backdrop"),
    "backdrop.layout": token.id(["tile", "cover", "contain"]),
    "backdrop.tile-size": token.dimension(),
    // The part of the backdrop kept in view when a screen crops it, and an optional second backdrop for phones.
    "backdrop.focus": token.position(),
    "backdrop.narrow-image": token.image("backdrop-narrow"),
    "brand.icon": token.image("icon"),
    // Cards over the backdrop: solid, tinted glass or frosted glass (theme-css.ts turns these into CSS variables).
    "card.glass": token.id(CARD_GLASS_MODES),
    "card.glass-opacity": token.id(CARD_OPACITY_STEPS),
    "card.glass-blur": token.dimension(),
  },
  {
    contrastPairs: [
      { foreground: "color.text-primary", background: "color.background" },
      { foreground: "color.text-primary", background: "color.surface" },
      { foreground: "color.text-secondary", background: "color.surface" },
      { foreground: "color.text-muted", background: "color.surface" },
      { foreground: "color.on-accent", background: "color.accent" },
      { foreground: "color.text-primary", background: "backdrop.gradient", under: "color.background" },
      // Text on Calomir's softer and layered backgrounds; translucent ones are judged over what they sit on.
      // Selected tabs, menu entries and pills, on cards and on the page:
      { foreground: "color.text-primary", background: "color.accent-soft", under: ["color.surface", "color.background"] },
      // The header bar and hovered tabs:
      { foreground: "color.text-primary", background: "color.surface-raised", under: "color.background" },
      // Hovered entries, code, highlighted rows and widgets' items:
      { foreground: "color.text-primary", background: "color.surface-strong", under: "color.surface" },
      { foreground: "color.text-secondary", background: "color.surface-strong", under: "color.surface" },
      { foreground: "color.text-muted", background: "color.surface-strong", under: "color.surface" },
      // Warning, error, success and information notes:
      { foreground: "color.text-primary", background: "color.warning-soft", under: "color.surface" },
      { foreground: "color.text-primary", background: "color.danger-soft", under: "color.surface" },
      { foreground: "color.text-primary", background: "color.success-soft", under: "color.surface" },
      { foreground: "color.text-primary", background: "color.info-soft", under: "color.surface" },
      // Danger buttons:
      { foreground: "color.on-danger", background: "color.danger", under: "color.surface" },
    ],
    colorScheme: "scheme",
    backdrop: {
      image: "backdrop.image", layout: "backdrop.layout", tileSize: "backdrop.tile-size", gradient: "backdrop.gradient",
      // Phones and narrow windows: the same width at which Settings' tables stack.
      focus: "backdrop.focus", narrowImage: "backdrop.narrow-image", narrowWidth: 640,
    },
  },
);

export type DashboardTokens = ContractTokens<typeof themeContract>;
