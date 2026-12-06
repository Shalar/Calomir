/**
 * Purpose: Renders the frontend's index.html with the theme applied before first paint.
 * Responsibilities: Set <html lang>, add data-theme and data-mode (and the visitor's data-card, data-card-opacity) to <html>,
 *                   inline the theme's CSS custom properties, set the
 *                   <title> to the instance name, and cache the template until the file changes.
 * Public APIs: PageRenderer, PageContext
 * Dependencies: node:fs, ../themes/theme-catalog, ../themes/card-glass
 * Notes: The CSS comes from the theme engine, which builds it only from validated typed values. As a
 *        second guard, "<" is refused so the CSS can never close the <style> element. The theme name and mode are
 *        re-checked by the catalog (only loaded names and known modes come out), and the title is HTML-escaped.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { DEFAULT_LANGUAGE, isSupportedLanguage } from "../i18n/languages.js";
import { CARD_CHOICES, isCardOpacity } from "../themes/card-glass.js";
import type { ThemeCatalog } from "../themes/theme-catalog.js";

/** What to render for one request. */
export interface PageContext {
  readonly theme: string;
  readonly mode: string;
  readonly title: string;
  /** A supported language code (src/i18n/languages), for <html lang>. */
  readonly language: string;
  /** The visitor's card choice ("theme" writes nothing) and glass opacity in percent (null writes nothing). */
  readonly card?: string;
  readonly cardOpacity?: number | null;
}

/** data-card and data-card-opacity for <html>, only from known values; the theme's own cards need neither. */
function cardAttributes(context: PageContext | undefined): string {
  const card = CARD_CHOICES.find((choice) => choice !== "theme" && choice === context?.card);
  const opacity = isCardOpacity(context?.cardOpacity) ? context.cardOpacity : undefined;
  return `${card === undefined ? "" : ` data-card="${card}"`}${opacity === undefined ? "" : ` data-card-opacity="${String(opacity)}"`}`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export class PageRenderer {
  private template: string | undefined;
  private templateTime = 0;

  public constructor(
    private readonly indexFile: string,
    private readonly themes: ThemeCatalog,
  ) {}

  public get available(): boolean {
    return existsSync(this.indexFile);
  }

  public render(context: PageContext | undefined): string {
    // Read again when the file changes: a rebuild renames the assets it points to (the demo rebuilds while running).
    const modified = statSync(this.indexFile).mtimeMs;
    if (this.template === undefined || modified !== this.templateTime) {
      this.template = readFileSync(this.indexFile, "utf8");
      this.templateTime = modified;
    }
    const selection = this.themes.select(context?.theme, context?.mode);
    const title = context === undefined ? "Calomir" : context.title;
    const language = isSupportedLanguage(context?.language) ? context.language : DEFAULT_LANGUAGE;
    if (selection.css.includes("<")) {
      throw new Error("Theme CSS contains '<'; refusing to inline it.");
    }
    return this.template
      .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`)
      .replace(/<html lang="[^"]*"/, `<html lang="${language}"`)
      .replace(/<html([^>]*)>/, `<html$1 data-theme="${selection.theme}" data-mode="${selection.mode}"${cardAttributes(context)}>`)
      .replace("</head>", `<style id="calomir-theme">${selection.css}</style>\n</head>`);
  }
}
