/**
 * Purpose: Everything about how the dashboard looks: installed themes, instance branding, and the theme, mode and
 *          language each visitor gets, and how their cards are drawn.
 * Responsibilities: Load stored themes into the catalog at startup (skipping any that no longer pass), install and
 *                   remove themes, read and save branding and the defaults, save a user's theme and mode, and work
 *                   out the effective theme, mode, title and language for a request (the server-rendered first paint).
 * Public APIs: AppearanceService, AppearanceView, PageContext, InstalledThemeView, ThemeSource
 * Dependencies: @nestjs/common, ../db, ../system/system-state-store, ../auth/principal-resolver, ../icons/icon-cache,
 *               ../preferences/preference.service, ../i18n/languages, ./theme-catalog, ./appearance-settings, ./card-glass
 * Notes: The defaults are Guest's preferences: a user without their own value gets Guest's. Branding is cached in
 *        memory and refreshed on write (single process). A removed or missing theme falls back to the built-in
 *        theme: removing one switches everyone using it (the default too) to the built-in theme.
 */
import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import type { Request } from "express";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { InstalledTheme, User } from "../db/entities/index.js";
import { GUEST_PREFERENCE_OWNER } from "../db/entities/preference.entity.js";
import { ConflictError, InvalidInputError, NotFoundError } from "../errors/app-errors.js";
import { IconCache } from "../icons/icon-cache.js";
import { parseAcceptLanguage, resolveLanguage, type LanguageCode } from "../i18n/languages.js";
import type { Principal } from "../permissions/principal.js";
import { PreferenceService } from "../preferences/preference.service.js";
import { SystemStateStore } from "../system/system-state-store.js";
import { BRANDING_KEY, brandingSchema, DEFAULT_BRANDING, type AppearanceSettings, type Branding, type UserAppearanceInput } from "./appearance-settings.js";
import type { CardChoice } from "./card-glass.js";
import { readThemeBundle } from "@diademwom/theme-engine/bundle";
import { DEFAULT_THEME, ThemeCatalog, type ModeChoice, type ThemeCheck, type ThemeImages, type ThemeSummary } from "./theme-catalog.js";
import { ThemeImageStore } from "./theme-images.js";

/** The repository (its id) and version a theme was installed from. */
export interface ThemeSource {
  readonly repository: string;
  readonly version: string;
}

export interface PageContext {
  readonly theme: string;
  readonly mode: ModeChoice;
  readonly title: string;
  /** The page's language (<html lang>): the user's choice, else the browser's if supported, else the default. */
  readonly language: LanguageCode;
  /** The visitor's cards: "theme" for the theme's own, else solid or a glass mode; and their glass opacity, if chosen. */
  readonly card: CardChoice;
  readonly cardOpacity: number | null;
}

/** What every visitor's browser needs to draw the shell. Nothing here is secret. */
export interface AppearanceView {
  readonly instanceName: string;
  readonly logo: string | null;
  readonly defaultTheme: string;
  readonly defaultMode: ModeChoice;
  readonly themes: readonly ThemeSummary[];
  /** The signed-in user's own choice; null for guests. */
  readonly preference: {
    readonly theme: string | null;
    readonly mode: ModeChoice | null;
    readonly card: CardChoice | null;
    readonly cardOpacity: number | null;
  } | null;
  /** What this visitor gets: their choice where valid, else the defaults ("theme" cards: the theme's own). */
  readonly effective: { readonly theme: string; readonly mode: ModeChoice; readonly card: CardChoice; readonly cardOpacity: number | null };
}

export interface InstalledThemeView extends ThemeSummary {
  readonly installedAt: string | null;
  readonly installedBy: string | null;
  /** How many users chose this theme themselves. */
  readonly users: number;
}

@Injectable()
export class AppearanceService implements OnModuleInit {
  private readonly logger = new Logger(AppearanceService.name);
  private readonly state = new SystemStateStore();
  private cached: Branding | undefined;

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(ThemeCatalog) private readonly catalog: ThemeCatalog,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(IconCache) private readonly icons: IconCache,
    @Inject(PreferenceService) private readonly preferences: PreferenceService,
    @Inject(ThemeImageStore) private readonly images: ThemeImageStore,
  ) {}

  public async onModuleInit(): Promise<void> {
    const rows = await this.database.fork().find(InstalledTheme, {}, { orderBy: { name: "asc" } });
    for (const row of rows) {
      const result = await this.catalog.install(row.name, row.document, "installed", true);
      if (!result.ok) {
        this.logger.warn(`Installed theme "${row.name}" no longer passes the checks and was skipped: ${result.errors.map((error) => error.message).join("; ")}`);
      }
      for (const warning of result.ok ? result.warnings.filter((item) => item.message.includes("contrast ratio")) : []) {
        this.logger.warn(`Installed theme "${row.name}": ${warning.message} Reinstalling it will need this fixed.`);
      }
    }
  }

  public async branding(): Promise<Branding> {
    this.cached ??= (await this.state.read(this.database.fork(), BRANDING_KEY, brandingSchema)) ?? DEFAULT_BRANDING;
    return this.cached;
  }

  /** Branding plus the defaults, as Settings → Appearance → Branding and defaults edits them. */
  public async settings(): Promise<AppearanceSettings> {
    const defaults = await this.preferences.defaults();
    return { ...(await this.branding()), defaultTheme: defaults.theme, defaultMode: defaults.mode, defaultLanguage: defaults.language };
  }

  /** Saves branding, and the defaults as Guest's preferences. */
  public async updateSettings(input: AppearanceSettings): Promise<AppearanceSettings> {
    if (!this.catalog.has(input.defaultTheme)) {
      throw new InvalidInputError(`There's no theme called "${input.defaultTheme}".`);
    }
    const branding: Branding = { instanceName: input.instanceName, logo: input.logo };
    await this.state.write(this.database.fork(), BRANDING_KEY, branding);
    this.cached = branding;
    await this.preferences.set(GUEST_PREFERENCE_OWNER, { theme: input.defaultTheme, mode: input.defaultMode, language: input.defaultLanguage });
    await this.icons.warm(input.logo, null);
    return this.settings();
  }

  public async viewFor(principal: Principal): Promise<AppearanceView> {
    const branding = await this.branding();
    const defaults = await this.preferences.defaults();
    const own = principal.kind === "user" ? await this.preferences.stored(principal.userId) : undefined;
    const selection = this.catalog.select(own?.theme, own?.mode ?? defaults.mode, defaults.theme);
    const card = own?.card ?? defaults.card;
    const cardOpacity = own?.cardOpacity ?? defaults.cardOpacity;
    return {
      instanceName: branding.instanceName,
      logo: branding.logo,
      defaultTheme: this.catalog.select(null, undefined, defaults.theme).theme,
      defaultMode: defaults.mode,
      themes: this.catalog.summaries(),
      preference: own === undefined ? null : { theme: own.theme ?? null, mode: own.mode ?? null, card: own.card ?? null, cardOpacity: own.cardOpacity ?? null },
      effective: { theme: selection.theme, mode: selection.mode, card, cardOpacity },
    };
  }

  /** The theme, mode, title and language the server writes into the page for this request. */
  public async pageContext(request: Request): Promise<PageContext> {
    const principal = await this.principals.resolve(request);
    const view = await this.viewFor(principal);
    const own = principal.kind === "user" ? (await this.preferences.stored(principal.userId)).language : undefined;
    const language = resolveLanguage(own ?? null, parseAcceptLanguage(request.get("accept-language")), (await this.preferences.defaults()).language).code;
    return { theme: view.effective.theme, mode: view.effective.mode, title: view.instanceName, language, card: view.effective.card, cardOpacity: view.effective.cardOpacity };
  }

  /** Saves a user's own appearance; null resets a value to the default, and a value that's left out is kept. */
  public async setPreference(userId: string, input: UserAppearanceInput): Promise<void> {
    if (typeof input.theme === "string" && !this.catalog.has(input.theme)) {
      throw new InvalidInputError(`There's no theme called "${input.theme}".`);
    }
    // Only what was sent: an omitted field keeps the user's current value.
    await this.preferences.set(userId, {
      ...(input.theme === undefined ? {} : { theme: input.theme }),
      ...(input.mode === undefined ? {} : { mode: input.mode }),
      ...(input.card === undefined ? {} : { card: input.card }),
      ...(input.cardOpacity === undefined ? {} : { cardOpacity: input.cardOpacity }),
    });
  }

  public async installedThemes(): Promise<InstalledThemeView[]> {
    const em = this.database.fork();
    const rows = new Map((await em.find(InstalledTheme, {})).map((row) => [row.name, row]));
    const views: InstalledThemeView[] = [];
    for (const summary of this.catalog.summaries()) {
      const row = rows.get(summary.name);
      const installer = row?.installedBy ?? null;
      views.push({
        ...summary,
        installedAt: row?.installedAt.toISOString() ?? null,
        installedBy: installer === null ? null : (await em.findOne(User, { id: installer }))?.username ?? null,
        users: (await this.preferences.usersWith("theme", summary.name)).length,
      });
    }
    return views;
  }

  public async checkTheme(name: string, document: unknown, images?: ThemeImages): Promise<ThemeCheck> {
    this.assertReplaceable(name);
    return this.catalog.check(name, document, images);
  }

  /** Installs or replaces a theme. Returns the check; nothing is stored unless it passed. */
  public async installTheme(name: string, document: unknown, installedBy: string, images?: ThemeImages, source?: ThemeSource): Promise<ThemeCheck & { readonly replaced: boolean }> {
    this.assertReplaceable(name);
    const replaced = this.catalog.has(name);
    const result = await this.catalog.install(name, document, images);
    if (result.ok) {
      await this.database.fork().upsert(InstalledTheme, {
        name, displayName: result.displayName, document, installedBy, installedAt: new Date(), sourceRepo: source?.repository ?? null, sourceVersion: source?.version ?? null,
      });
      await this.images.save(name, result.images, result.staleImages);
    }
    return { ok: result.ok, errors: result.errors, warnings: result.warnings, displayName: result.displayName, modes: result.modes, previewCss: result.previewCss, replaced };
  }

  /** Checks a theme bundle (a .zip with theme.json and optional images) without storing anything. */
  public async checkBundle(name: string, bytes: Uint8Array): Promise<ThemeCheck> {
    const bundle = AppearanceService.unpack(name, bytes);
    return bundle.ok ? this.checkTheme(name, bundle.document, bundle.images) : bundle.failed;
  }

  /** Installs or replaces a theme from a bundle; its images are stored with it. */
  public async installBundle(name: string, bytes: Uint8Array, installedBy: string, source?: ThemeSource): Promise<ThemeCheck & { readonly replaced: boolean }> {
    this.assertReplaceable(name);
    const bundle = AppearanceService.unpack(name, bytes);
    return bundle.ok ? this.installTheme(name, bundle.document, installedBy, bundle.images, source) : { ...bundle.failed, replaced: false };
  }

  /** Where each installed theme came from (themes from repositories only). */
  public async themeSources(): Promise<Map<string, ThemeSource>> {
    const rows = await this.database.fork().find(InstalledTheme, { sourceRepo: { $ne: null } });
    return new Map(rows.map((row) => [row.name, { repository: row.sourceRepo ?? "", version: row.sourceVersion ?? "" }]));
  }

  public async removeTheme(name: string): Promise<void> {
    this.assertReplaceable(name);
    if (!this.catalog.has(name)) {
      throw new NotFoundError(`There's no theme called "${name}".`);
    }
    await this.database.fork().nativeDelete(InstalledTheme, { name });
    // Everyone who used it, the instance default (Guest) included, moves to the built-in theme.
    await this.preferences.replaceValue("theme", name, DEFAULT_THEME);
    this.catalog.remove(name);
    await this.images.removeUnused(name, this.catalog.imagesInUse());
  }

  /** Reads a bundle; a broken archive becomes a failed check with the engine's (inert) messages. */
  private static unpack(name: string, bytes: Uint8Array):
    | { readonly ok: true; readonly document: unknown; readonly images: ThemeImages }
    | { readonly ok: false; readonly failed: ThemeCheck } {
    const bundle = readThemeBundle(bytes, { file: `${name}.zip` });
    if (!bundle.ok) {
      return { ok: false, failed: { ok: false, errors: bundle.errors.map((error) => ({ message: error.message, ...(error.pointer === undefined ? {} : { pointer: error.pointer }) })), warnings: [], displayName: name, modes: [], previewCss: "" } };
    }
    let document: unknown;
    try {
      document = JSON.parse(bundle.theme);
    } catch {
      return { ok: false, failed: { ok: false, errors: [{ message: "theme.json isn't valid JSON." }], warnings: [], displayName: name, modes: [], previewCss: "" } };
    }
    return { ok: true, document, images: bundle.images };
  }

  private assertReplaceable(name: string): void {
    if (this.catalog.isBuiltin(name)) {
      throw new ConflictError(`"${name}" is a built-in theme; it can't be replaced or removed. Choose another name.`);
    }
  }
}
