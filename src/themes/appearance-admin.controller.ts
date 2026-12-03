/**
 * Purpose: Admin routes for the instance's look: branding, default theme and mode, and installing themes.
 * Responsibilities: GET/PUT /api/admin/appearance (settings), GET /api/admin/themes (installed themes and usage),
 *                   POST /api/admin/themes/check (validate and preview without storing), POST /api/admin/themes
 *                   (install or replace), POST /api/admin/themes/bundle/check and /api/admin/themes/bundle (the same
 *                   for a .zip bundle with images, base64 in JSON), GET /api/admin/themes/:name/values (a theme's values
 *                   for the theme builder), DELETE /api/admin/themes/:name. Every change is audited.
 * Public APIs: AppearanceAdminController, THEME_BUNDLE_PATH
 * Dependencies: @nestjs/common, zod, ./appearance.service, ./appearance-settings, ../audit, ../permissions
 * Notes: All routes need appearance.manage. Theme documents are untrusted and go only to the theme engine; they
 *        are never logged or audited (only the name is).
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { InvalidInputError, NotFoundError } from "../errors/app-errors.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import type { UserPrincipal } from "../permissions/principal.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { appearanceSettingsSchema, themeBundleSchema, themeInstallSchema, type AppearanceSettings } from "./appearance-settings.js";
import { AppearanceService, type InstalledThemeView } from "./appearance.service.js";
import type { BuilderValues } from "./builder-values.js";
import { ThemeCatalog, type ThemeCheck } from "./theme-catalog.js";

/** The bundle routes, which get a larger JSON body limit (nest-app-factory). */
export const THEME_BUNDLE_PATH = "/api/admin/themes/bundle";

@Controller("api/admin")
@RequirePermission(Permissions.appearanceManage)
export class AppearanceAdminController {
  public constructor(
    @Inject(AppearanceService) private readonly appearance: AppearanceService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(ThemeCatalog) private readonly catalog: ThemeCatalog,
  ) {}

  @Get("appearance")
  public async settings(): Promise<AppearanceSettings> {
    return this.appearance.settings();
  }

  @Put("appearance")
  public async update(@Body() body: unknown, @CurrentRequest() request: Request): Promise<AppearanceSettings> {
    const input = parseInput(appearanceSettingsSchema, body);
    const before = await this.appearance.settings();
    const saved = await this.appearance.updateSettings(input);
    const fields = (Object.keys(input) as (keyof AppearanceSettings)[]).filter((key) => before[key] !== input[key]);
    await this.audit.record({ actor: await this.user(request), action: "appearance.update", details: { fields } });
    return saved;
  }

  @Get("themes")
  public async themes(): Promise<InstalledThemeView[]> {
    return this.appearance.installedThemes();
  }

  @Get("themes/:name/values")
  public values(@Param("name") name: string): BuilderValues {
    const values = ThemeCatalog.isValidName(name) ? this.catalog.builderValues(name) : undefined;
    if (values === undefined) {
      throw new NotFoundError(`There's no theme called "${name}".`);
    }
    return values;
  }

  @Post("themes/check")
  @HttpCode(200)
  public async check(@Body() body: unknown): Promise<ThemeCheck> {
    const input = parseInput(themeInstallSchema, body);
    return this.appearance.checkTheme(input.name, input.document);
  }

  @Post("themes")
  public async install(@Body() body: unknown, @CurrentRequest() request: Request): Promise<ThemeCheck> {
    const input = parseInput(themeInstallSchema, body);
    const actor = await this.user(request);
    const result = await this.appearance.installTheme(input.name, input.document, actor.userId);
    if (!result.ok) {
      throw new InvalidInputError("The theme didn't pass the checks, so it wasn't installed.", result.errors.map((error) => (error.pointer === undefined ? error.message : `${error.pointer}: ${error.message}`)));
    }
    await this.audit.record({ actor, action: result.replaced ? "theme.replace" : "theme.install", target: input.name, details: { displayName: result.displayName } });
    return result;
  }

  @Post("themes/bundle/check")
  @HttpCode(200)
  public async checkBundle(@Body() body: unknown): Promise<ThemeCheck> {
    const input = parseInput(themeBundleSchema, body);
    return this.appearance.checkBundle(input.name, Buffer.from(input.data, "base64"));
  }

  @Post("themes/bundle")
  public async installBundle(@Body() body: unknown, @CurrentRequest() request: Request): Promise<ThemeCheck> {
    const input = parseInput(themeBundleSchema, body);
    const actor = await this.user(request);
    const result = await this.appearance.installBundle(input.name, Buffer.from(input.data, "base64"), actor.userId);
    if (!result.ok) {
      throw new InvalidInputError("The theme didn't pass the checks, so it wasn't installed.", result.errors.map((error) => (error.pointer === undefined ? error.message : `${error.pointer}: ${error.message}`)));
    }
    await this.audit.record({ actor, action: result.replaced ? "theme.replace" : "theme.install", target: input.name, details: { displayName: result.displayName, bundle: true } });
    return result;
  }

  @Delete("themes/:name")
  @HttpCode(204)
  public async remove(@Param("name") name: string, @CurrentRequest() request: Request): Promise<void> {
    if (!ThemeCatalog.isValidName(name)) {
      throw new InvalidInputError("That isn't a theme name.");
    }
    await this.appearance.removeTheme(name);
    await this.audit.record({ actor: await this.user(request), action: "theme.remove", target: name });
  }

  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new Error("Guard let a guest through to an admin route.");
    }
    return principal;
  }
}
