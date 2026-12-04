/**
 * Purpose: MikroORM entity for themes an administrator installed (the built-in theme isn't stored).
 * Responsibilities: Define the calomir_theme table: the theme's name, display name and its DTCG document, and the
 *                   repository and version it came from (null for an upload or the builder).
 * Public APIs: InstalledTheme, InstalledThemeSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: The document is untrusted JSON. It's validated by the theme engine on install and again on every load
 *        at startup; a stored theme that no longer loads is skipped, never trusted.
 */
import { defineEntity, p } from "@mikro-orm/core";

export const InstalledThemeSchema = defineEntity({
  name: "InstalledTheme",
  tableName: "calomir_theme",
  properties: {
    /** Matches the engine's THEME_NAME_PATTERN; used in data-theme and the CSS route. */
    name: p.string().length(64).primary(),
    displayName: p.string().length(128),
    document: p.json<unknown>(),
    installedBy: p.uuid().nullable(),
    sourceRepo: p.string().length(64).nullable(),
    sourceVersion: p.string().length(32).nullable(),
    installedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class InstalledTheme extends InstalledThemeSchema.class {}
InstalledThemeSchema.setClass(InstalledTheme);
