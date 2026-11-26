/**
 * Purpose: Renders the frontend's index.html with the theme applied before first paint.
 * Responsibilities: Add data-theme and data-mode to <html>, inline the theme's CSS custom properties,
 *                   and cache the template.
 * Public APIs: PageRenderer
 * Dependencies: node:fs, ../themes/theme-catalog
 * Notes: The CSS comes from the theme engine, which builds it only from validated typed values. As a
 *        second guard, "<" is refused so the CSS can never close the <style> element.
 */
import { existsSync, readFileSync } from "node:fs";
import type { ThemeCatalog } from "../themes/theme-catalog.js";

export class PageRenderer {
  private template: string | undefined;

  public constructor(
    private readonly indexFile: string,
    private readonly themes: ThemeCatalog,
  ) {}

  public get available(): boolean {
    return existsSync(this.indexFile);
  }

  public render(requestedTheme: string | undefined, requestedMode: string | undefined): string {
    this.template ??= readFileSync(this.indexFile, "utf8");
    const selection = this.themes.select(requestedTheme, requestedMode);
    if (selection.css.includes("<")) {
      throw new Error("Theme CSS contains '<'; refusing to inline it.");
    }
    return this.template
      .replace(/<html([^>]*)>/, `<html$1 data-theme="${selection.theme}" data-mode="${selection.mode}">`)
      .replace("</head>", `<style id="calomir-theme">${selection.css}</style>\n</head>`);
  }
}
