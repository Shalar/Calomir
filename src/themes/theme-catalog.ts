/**
 * Purpose: Holds the loaded themes and answers what a page should render.
 * Responsibilities: Load the protected built-in theme, check and install admin-supplied themes (contrast is
 *                   enforced), remove them, list them with their modes and logo variants, resolve a requested
 *                   theme and mode (falling back safely), and cache each theme's CSS.
 * Public APIs: ThemeCatalog, THEME_NAME, ThemeSelection, ThemeSummary, ThemeCheck, ThemeProblem, DEFAULT_THEME, DEFAULT_MODE,
 *              ModeChoice, MODE_CHOICES
 * Dependencies: @diademwom/theme-engine, ./theme-contract, ./theme-css, ./builtin/calomir.theme.json
 * Notes: Theme documents are untrusted; only the engine reads them. Storage is ThemeStore's job; this class is
 *        memory only, shared by the page renderer and the normal-mode app.
 */
import { readFileSync } from "node:fs";
import { ThemeEngine, type Diagnostic } from "@diademwom/theme-engine";
import { themeContract, type DashboardTokens } from "./theme-contract.js";
import { previewCss, SYSTEM_MODE, themeCss, themeModes } from "./theme-css.js";

export const DEFAULT_THEME = "calomir";
export const DEFAULT_MODE = "dark";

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
    const engine = new ThemeEngine<DashboardTokens>({ contract: themeContract, defaultTheme: DEFAULT_THEME, contrast: "reject" });
    const builtin: unknown = JSON.parse(readFileSync(new URL("./builtin/calomir.theme.json", import.meta.url), "utf8"));
    const result = await engine.load(DEFAULT_THEME, builtin, { protected: true });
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

  public has(name: string): boolean {
    return this.engine.has(name);
  }

  public isBuiltin(name: string): boolean {
    return this.engine.isProtected(name);
  }

  public displayName(name: string): string {
    return this.displayNames.get(name) ?? name;
  }

  public summaries(): ThemeSummary[] {
    return [...this.engine.names()]
      .sort((a, b) => (this.isBuiltin(a) === this.isBuiltin(b) ? this.displayName(a).localeCompare(this.displayName(b)) : this.isBuiltin(a) ? -1 : 1))
      .map((name) => this.summary(name));
  }

  /** Runs every install check without storing anything. */
  public async check(name: string, document: unknown): Promise<ThemeCheck> {
    const result = await this.engine.validate(name, document, { file: `${name}.json` });
    const displayName = displayNameOf(document, name);
    if (!result.ok) {
      return { ok: false, errors: result.errors.map(problem), warnings: result.warnings.map(problem), displayName, modes: [], previewCss: "" };
    }
    return { ok: true, errors: [], warnings: result.warnings.map(problem), displayName, modes: themeModes(result.theme), previewCss: previewCss(result.theme, name) };
  }

  /** Loads (or replaces) a theme. A failed check leaves any previous version in place. */
  public async install(name: string, document: unknown): Promise<ThemeCheck> {
    const check = await this.check(name, document);
    if (!check.ok) {
      return check;
    }
    const result = await this.engine.load(name, document, { file: `${name}.json` });
    if (!result.ok) {
      return { ...check, ok: false, errors: result.errors.map(problem), previewCss: "" };
    }
    this.displayNames.set(name, check.displayName);
    this.cssCache.delete(name);
    return check;
  }

  /** Removes an installed theme. The built-in theme can't be removed. */
  public remove(name: string): boolean {
    const removed = this.engine.unload(name);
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
    const theme = this.engine.has(wanted) ? wanted : DEFAULT_THEME;
    const modes = themeModes(this.engine.getTheme(theme));
    const fallbackMode = this.engine.getTheme(theme).modifiers.find((modifier) => modifier.name === "mode")?.defaultContext;
    const mode = MODE_CHOICES.find((choice) => choice === requestedMode && (choice === SYSTEM_MODE || modes.includes(choice)))
      ?? MODE_CHOICES.find((choice) => choice === fallbackMode)
      ?? DEFAULT_MODE;
    return { theme, mode, css: this.cssFor(theme) };
  }

  /** The theme's CSS (the built-in theme's for an unknown name). */
  public cssFor(name: string): string {
    const theme = this.engine.has(name) ? name : DEFAULT_THEME;
    let css = this.cssCache.get(theme);
    if (css === undefined) {
      css = themeCss(this.engine.getTheme(theme));
      this.cssCache.set(theme, css);
    }
    return css;
  }

  private summary(name: string): ThemeSummary {
    const modes = themeModes(this.engine.getTheme(name));
    const logos: Record<string, LogoVariant> = {};
    for (const mode of modes.length === 0 ? ["default"] : modes) {
      logos[mode] = this.engine.getToken(name, "brand.logo", mode === "default" ? {} : { mode });
    }
    return { name, displayName: this.displayName(name), builtin: this.isBuiltin(name), modes, logos };
  }
}
