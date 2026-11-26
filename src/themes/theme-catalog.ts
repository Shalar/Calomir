/**
 * Purpose: Holds the loaded themes and produces the CSS and attributes for a page's first paint.
 * Responsibilities: Load the protected built-in theme at startup, resolve a requested theme and mode
 *                   (falling back to the default), and render the theme's CSS once per theme.
 * Public APIs: ThemeCatalog, ThemeSelection, DEFAULT_THEME, DEFAULT_MODE
 * Dependencies: @diademwom/theme-engine, ./theme-contract, ./builtin/calomir.theme.json
 * Notes: Stage 4 adds per-user choice and admin-installed themes on top of select().
 */
import { readFileSync } from "node:fs";
import { ThemeEngine } from "@diademwom/theme-engine";
import { THEME_MODES, themeContract, type DashboardTokens, type ThemeMode } from "./theme-contract.js";

export const DEFAULT_THEME = "calomir";
export const DEFAULT_MODE: ThemeMode = "dark";

export interface ThemeSelection {
  readonly theme: string;
  readonly mode: ThemeMode;
  readonly css: string;
}

export class ThemeCatalog {
  private readonly cssCache = new Map<string, string>();

  private constructor(private readonly engine: ThemeEngine<DashboardTokens>) {}

  public static async create(): Promise<ThemeCatalog> {
    const engine = new ThemeEngine<DashboardTokens>({ contract: themeContract, defaultTheme: DEFAULT_THEME, contrast: "reject" });
    const builtin: unknown = JSON.parse(readFileSync(new URL("./builtin/calomir.theme.json", import.meta.url), "utf8"));
    const result = await engine.load(DEFAULT_THEME, builtin, { protected: true });
    if (!result.ok) {
      throw new Error(`The built-in theme is invalid: ${result.errors.map((error) => error.message).join("; ")}`);
    }
    return new ThemeCatalog(engine);
  }

  /** The theme and mode to render. Unknown names and modes fall back to the defaults. */
  public select(requestedTheme: string | undefined, requestedMode: string | undefined): ThemeSelection {
    const theme = requestedTheme !== undefined && this.engine.has(requestedTheme) ? requestedTheme : DEFAULT_THEME;
    const mode = THEME_MODES.find((candidate) => candidate === requestedMode) ?? DEFAULT_MODE;
    return { theme, mode, css: this.cssFor(theme) };
  }

  private cssFor(theme: string): string {
    let css = this.cssCache.get(theme);
    if (css === undefined) {
      css = this.engine.getTheme(theme).toCss();
      this.cssCache.set(theme, css);
    }
    return css;
  }
}
