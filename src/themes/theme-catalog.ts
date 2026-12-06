/**
 * Purpose: Holds the loaded themes and answers what a page should render.
 * Responsibilities: Load the hidden base and the protected built-in theme, check and install admin-supplied themes
 *                   and theme bundles' images (contrast is enforced), remove them, list them with their modes and
 *                   logo variants, resolve a requested theme and mode (falling back safely), and cache each theme's CSS.
 * Public APIs: ThemeCatalog, THEME_NAME, ThemeSelection, ThemeSummary, ThemeCheck, ThemeProblem, DEFAULT_THEME, DEFAULT_MODE,
 *              ModeChoice, MODE_CHOICES
 * Dependencies: @diademwom/theme-engine, ./theme-contract, ./theme-css, ./base-theme, ./card-glass, ./builtin/calomir.theme.json
 * Notes: Theme documents are untrusted; only the engine reads them. Storage is AppearanceService's job; this class
 *        is memory only, shared by the page renderer and the normal-mode app. Every theme, the built-in one
 *        included, extends the hidden base (BASE_THEME), which gives the tokens a theme leaves out (the backdrop and
 *        theme icon) neutral values; the base can't be listed, selected, replaced or removed.
 */
import { readFileSync } from "node:fs";
import { ThemeEngine, type Diagnostic, type ThemeImage } from "@diademwom/theme-engine";
import type { CheckedImage } from "@diademwom/theme-engine/bundle";
import { BASE_THEME, baseTheme, OPTIONAL_TOKENS } from "./base-theme.js";
import { cardDefaults, glassContrastProblems, type CardDefaults } from "./card-glass.js";
import type { BuilderValues } from "./builder-values.js";
import { readBuilderValues } from "./builder-values-reader.js";
import { themeContract, type DashboardTokens } from "./theme-contract.js";
import { previewCss, SYSTEM_MODE, themeCss, themeModes } from "./theme-css.js";

export const DEFAULT_THEME = "calomir";
export const DEFAULT_MODE = "dark";

/** Where a theme's images are served from (ThemeImagesController); the engine builds its CSS url() from this. */
export function themeImageUrl(name: string): string {
  return `/api/themes/images/${name}`;
}

/** A bundle's checked images, or "installed" when reloading a stored theme whose images are already stored. */
export type ThemeImages = readonly CheckedImage[] | "installed";

/** What a user or the instance can ask for: a theme's mode, or follow the device. */
export const MODE_CHOICES = ["dark", "light", "system"] as const;
export type ModeChoice = (typeof MODE_CHOICES)[number];

export type LogoVariant = "color" | "light" | "dark";

export interface ThemeSelection {
  readonly theme: string;
  readonly mode: ModeChoice;
  readonly css: string;
}

export interface ThemeSummary {
  readonly name: string;
  readonly displayName: string;
  readonly builtin: boolean;
  /** The theme's modes; empty when it has a single look. */
  readonly modes: readonly string[];
  /** Which built-in logo suits each mode ("default" for a theme without modes). */
  readonly logos: Readonly<Record<string, LogoVariant>>;
  /** The theme's own icon for the header logo in each mode (its address), or null where it has none. */
  readonly icons: Readonly<Record<string, string | null>>;
  /** The theme's cards in each mode ("default" for a theme without modes): solid or glass, and the glass opacity. */
  readonly cards: Readonly<Record<string, CardDefaults>>;
}

export interface ThemeProblem {
  readonly message: string;
  readonly pointer?: string;
  readonly tokenPath?: string;
  readonly variant?: string;
}

export interface ThemeCheck {
  readonly ok: boolean;
  readonly errors: readonly ThemeProblem[];
  readonly warnings: readonly ThemeProblem[];
  readonly displayName: string;
  readonly modes: readonly string[];
  /** CSS scoped to [data-theme-preview="<name>"], for showing the theme before it's installed. */
  readonly previewCss: string;
}

/** An install that passed: the images to store and the image names nothing uses any more. */
export interface ThemeInstall extends ThemeCheck {
  readonly images: readonly ThemeImage[];
  readonly staleImages: readonly string[];
}

const MAX_DISPLAY_NAME = 128;
/** Lowercase subset of the engine's name rule, so names are safe in URLs, attributes and file names. */
export const THEME_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function problem(diagnostic: Diagnostic): ThemeProblem {
  return {
    message: diagnostic.message,
    ...(diagnostic.pointer === undefined ? {} : { pointer: diagnostic.pointer }),
    ...(diagnostic.tokenPath === undefined ? {} : { tokenPath: diagnostic.tokenPath }),
    ...(diagnostic.variant === undefined ? {} : { variant: diagnostic.variant }),
  };
}

/** The document's own "name", if it's a sensible string; otherwise the theme's identifier. */
function displayNameOf(document: unknown, fallback: string): string {
  if (typeof document === "object" && document !== null && "name" in document) {
    const name: unknown = document.name;
    if (typeof name === "string" && name.trim() !== "" && name.trim().length <= MAX_DISPLAY_NAME) {
      return name.trim();
    }
  }
  return fallback;
}

export class ThemeCatalog {
  private readonly cssCache = new Map<string, string>();
  private readonly displayNames = new Map<string, string>();

  private constructor(private readonly engine: ThemeEngine<DashboardTokens>) {}

  public static async create(): Promise<ThemeCatalog> {
    const engine = new ThemeEngine<DashboardTokens>({ contract: themeContract, defaultTheme: DEFAULT_THEME, contrast: "reject", imageUrl: themeImageUrl });
    const builtin: unknown = JSON.parse(readFileSync(new URL("./builtin/calomir.theme.json", import.meta.url), "utf8"));
    // The base only supplies defaults and is never shown, so its contrast isn't judged (its on-danger default, the
    // accent's text colour, isn't meant for the built-in's bright dark-mode danger). Every theme that extends it is
    // checked with those defaults in place.
    const base = await engine.load(BASE_THEME, baseTheme(builtin), { protected: true, contrast: "warn" });
    if (!base.ok) {
      throw new Error(`The base theme is invalid: ${base.errors.map((error) => error.message).join("; ")}`);
    }
    const result = await engine.load(DEFAULT_THEME, builtin, { protected: true, extends: BASE_THEME });
    if (!result.ok) {
      throw new Error(`The built-in theme is invalid: ${result.errors.map((error) => error.message).join("; ")}`);
    }
    const catalog = new ThemeCatalog(engine);
    catalog.displayNames.set(DEFAULT_THEME, displayNameOf(builtin, "Calomir"));
    return catalog;
  }

  public static isValidName(name: string): boolean {
    return THEME_NAME.test(name);
  }

  /** Whether a theme by that name can be shown (the hidden base can't). */
  public has(name: string): boolean {
    return name !== BASE_THEME && this.engine.has(name);
  }

  /** Built-in themes (and the hidden base) can't be replaced or removed. */
  public isBuiltin(name: string): boolean {
    return this.engine.isProtected(name);
  }

  public displayName(name: string): string {
    return this.displayNames.get(name) ?? name;
  }

  public summaries(): ThemeSummary[] {
    return [...this.engine.names()].filter((name) => name !== BASE_THEME)
      .sort((a, b) => (this.isBuiltin(a) === this.isBuiltin(b) ? this.displayName(a).localeCompare(this.displayName(b)) : this.isBuiltin(a) ? -1 : 1))
      .map((name) => this.summary(name));
  }

  /**
   * Runs every install check without storing anything. `stored` is for themes installed before: their contrast
   * problems only warn (they passed when installed; later Calomir versions check more pairs), so an upgrade never
   * drops a theme in use. Glass contrast still refuses.
   */
  public async check(name: string, document: unknown, images?: ThemeImages, stored = false): Promise<ThemeCheck> {
    const displayName = displayNameOf(document, name);
    // On its own, the theme may only lack the optional tokens; the base fills those in.
    const own = await this.engine.validate(name, document, { file: `${name}.json`, ...(images === undefined ? {} : { images }), ...(stored ? { contrast: "warn" as const } : {}) });
    const blocking = own.ok ? [] : own.errors.filter((error) => !(error.code === "missing-token" && error.tokenPath !== undefined && OPTIONAL_TOKENS.has(error.tokenPath)));
    if (blocking.length > 0) {
      return { ok: false, errors: blocking.map(problem), warnings: own.warnings.map(problem), displayName, modes: [], previewCss: "" };
    }
    const result = await this.engine.validate(name, document, this.loadOptions(name, images, stored));
    if (!result.ok) {
      return { ok: false, errors: result.errors.map(problem), warnings: result.warnings.map(problem), displayName, modes: [], previewCss: "" };
    }
    // Glass cards let the backdrop through, so their text must stay readable over it (card-glass.ts).
    const glass = glassContrastProblems(result.theme);
    if (glass.length > 0) {
      return { ok: false, errors: glass, warnings: result.warnings.map(problem), displayName, modes: [], previewCss: "" };
    }
    return { ok: true, errors: [], warnings: result.warnings.map(problem), displayName, modes: themeModes(result.theme), previewCss: previewCss(result.theme, name) };
  }

  /** Loads (or replaces) a theme. A failed check leaves any previous version in place. `stored`: see check. */
  public async install(name: string, document: unknown, images?: ThemeImages, stored = false): Promise<ThemeInstall> {
    const check = await this.check(name, document, images, stored);
    if (!check.ok) {
      return { ...check, images: [], staleImages: [] };
    }
    const result = await this.engine.load(name, document, this.loadOptions(name, images, stored));
    if (!result.ok) {
      return { ...check, ok: false, errors: result.errors.map(problem), previewCss: "", images: [], staleImages: [] };
    }
    this.displayNames.set(name, check.displayName);
    this.cssCache.delete(name);
    return { ...check, images: result.images, staleImages: result.staleImages };
  }

  /** Removes an installed theme. The built-in theme can't be removed. */
  public remove(name: string): boolean {
    const removed = name !== BASE_THEME && this.engine.unload(name);
    if (removed) {
      this.cssCache.delete(name);
      this.displayNames.delete(name);
    }
    return removed;
  }

  /**
   * The theme and mode to render. No requested theme means `fallbackTheme` (the instance default). A theme that's
   * requested (or the default) but not installed, e.g. removed, gives the built-in theme. A mode the theme lacks
   * falls back to its default mode.
   */
  public select(requestedTheme: string | null | undefined, requestedMode: string | null | undefined, fallbackTheme: string = DEFAULT_THEME): ThemeSelection {
    const wanted = requestedTheme ?? fallbackTheme;
    const theme = this.has(wanted) ? wanted : DEFAULT_THEME;
    const modes = themeModes(this.engine.getTheme(theme));
    const fallbackMode = this.engine.getTheme(theme).modifiers.find((modifier) => modifier.name === "mode")?.defaultContext;
    const mode = MODE_CHOICES.find((choice) => choice === requestedMode && (choice === SYSTEM_MODE || modes.includes(choice)))
      ?? MODE_CHOICES.find((choice) => choice === fallbackMode)
      ?? DEFAULT_MODE;
    return { theme, mode, css: this.cssFor(theme) };
  }

  /** The theme's CSS (the built-in theme's for an unknown name). */
  public cssFor(name: string): string {
    const theme = this.has(name) ? name : DEFAULT_THEME;
    let css = this.cssCache.get(theme);
    if (css === undefined) {
      css = themeCss(this.engine.getTheme(theme));
      this.cssCache.set(theme, css);
    }
    return css;
  }

  /** A theme's values in the builder's format, or undefined if there's no such theme. */
  public builderValues(name: string): BuilderValues | undefined {
    return this.has(name) ? readBuilderValues(this.engine.getTheme(name), this.displayName(name), themeImageUrl) : undefined;
  }

  /** Image names some loaded theme still uses, for cleaning up after a removal. */
  public imagesInUse(): ReadonlySet<string> {
    return new Set(this.engine.imagesInUse());
  }

  private loadOptions(name: string, images: ThemeImages | undefined, stored: boolean): { file: string; extends: string; images?: ThemeImages; contrast?: "warn" } {
    return { file: `${name}.json`, extends: BASE_THEME, ...(images === undefined ? {} : { images }), ...(stored ? { contrast: "warn" as const } : {}) };
  }

  private summary(name: string): ThemeSummary {
    const modes = themeModes(this.engine.getTheme(name));
    const logos: Record<string, LogoVariant> = {};
    const icons: Record<string, string | null> = {};
    for (const mode of modes.length === 0 ? ["default"] : modes) {
      const input = mode === "default" ? {} : { mode };
      logos[mode] = this.engine.getToken(name, "brand.logo", input);
      const icon = this.engine.getToken(name, "brand.icon", input).name;
      icons[mode] = icon === null ? null : themeImageUrl(icon);
    }
    const cards = cardDefaults(this.engine.getTheme(name), modes);
    return { name, displayName: this.displayName(name), builtin: this.isBuiltin(name), modes, logos, icons, cards };
  }
}
