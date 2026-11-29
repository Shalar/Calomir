/**
 * Purpose: Renders the frontend's index.html with the theme applied before first paint.
 * Responsibilities: Set <html lang>, add data-theme and data-mode to <html>, inline the theme's CSS custom properties, set the
 *                   <title> to the instance name, and cache the template.
 * Public APIs: PageRenderer, PageContext
 * Dependencies: node:fs, ../themes/theme-catalog
 * Notes: The CSS comes from the theme engine, which builds it only from validated typed values. As a
 *        second guard, "<" is refused so the CSS can never close the <style> element. The theme name and mode are
 *        re-checked by the catalog (only loaded names and known modes come out), and the title is HTML-escaped.
 */
import { existsSync, readFileSync } from "node:fs";
import { DEFAULT_LANGUAGE, isSupportedLanguage } from "../i18n/languages.js";
import type { ThemeCatalog } from "../themes/theme-catalog.js";

/** What to render for one request. */
export interface PageContext {
  readonly theme: string;
  readonly mode: string;
  readonly title: string;
  /** A supported language code (src/i18n/languages), for <html lang>. */
  readonly language: string;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export class PageRenderer {
  private template: string | undefined;

  public constructor(
    private readonly indexFile: string,
    private readonly themes: ThemeCatalog,
  ) {}

  public get available(): boolean {
    return existsSync(this.indexFile);
  }

  public render(context: PageContext | undefined): string {
    this.template ??= readFileSync(this.indexFile, "utf8");
    const selection = this.themes.select(context?.theme, context?.mode);
    const title = context === undefined ? "Calomir" : context.title;
    const language = isSupportedLanguage(context?.language) ? context.language : DEFAULT_LANGUAGE;
    if (selection.css.includes("<")) {
      throw new Error("Theme CSS contains '<'; refusing to inline it.");
    }
    return this.template
      .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`)
      .replace(/<html lang="[^"]*"/, `<html lang="${language}"`)
      .replace(/<html([^>]*)>/, `<html$1 data-theme="${selection.theme}" data-mode="${selection.mode}">`)
      .replace("</head>", `<style id="calomir-theme">${selection.css}</style>\n</head>`);
  }
}
