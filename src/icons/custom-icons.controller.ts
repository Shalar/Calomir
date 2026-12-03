/**
 * Purpose: Admin routes for the instance's own icons (Settings → Appearance → Icons), and their names for pickers.
 * Responsibilities: GET /api/admin/icons lists icons with where they're used; POST adds one; PUT /:name replaces its
 *                   file; POST /:name/rename renames it (optionally updating entries); DELETE /:name removes it. All
 *                   need icons.manage and are audited (icons.upload, icons.replace, icons.rename, icons.delete).
 *                   GET /api/admin/menu/custom-icons lists names for the menu entry dialog (menu.manage).
 * Public APIs: CustomIconsController, ICON_UPLOAD_PATH
 * Dependencies: @nestjs/common, express, zod, ../audit, ../auth/principal-resolver, ../permissions, ./custom-icons.service
 * Notes: Files travel as base64 in JSON (API writes are JSON only); this path gets a larger body limit.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { describePrincipal } from "../permissions/principal.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { CustomIconsService, type CustomIconView } from "./custom-icons.service.js";

/** The upload routes, which get a larger JSON body limit (nest-app-factory). */
export const ICON_UPLOAD_PATH = "/api/admin/icons";

// 1 MB as base64 is about 1.4 MB.
const data = z.base64().max(1_500_000);
const name = z.string().trim().min(1).max(64);
const addSchema = z.object({ name, data }).strict();
const replaceSchema = z.object({ data }).strict();
const renameSchema = z.object({ name, updateEntries: z.boolean().default(true) }).strict();

@Controller("api/admin")
export class CustomIconsController {
  public constructor(
    @Inject(CustomIconsService) private readonly icons: CustomIconsService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get("icons")
  @RequirePermission(Permissions.iconsManage)
  public async list(): Promise<CustomIconView[]> {
    return this.icons.list();
  }

  @Get("menu/custom-icons")
  @RequirePermission(Permissions.menuManage)
  public async names(): Promise<string[]> {
    return this.icons.names();
  }

  @Post("icons")
  @RequirePermission(Permissions.iconsManage)
  public async add(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ name: string }> {
    const input = parseInput(addSchema, body);
    const actor = await this.principals.resolve(request);
    await this.icons.add(input.name, Buffer.from(input.data, "base64"), describePrincipal(actor));
    await this.audit.record({ actor, action: "icons.upload", target: input.name });
    return { name: input.name };
  }

  @Put("icons/:name")
  @HttpCode(204)
  @RequirePermission(Permissions.iconsManage)
  public async replace(@Param("name") iconName: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(replaceSchema, body);
    const actor = await this.principals.resolve(request);
    await this.icons.replace(parseInput(name, iconName), Buffer.from(input.data, "base64"), describePrincipal(actor));
    await this.audit.record({ actor, action: "icons.replace", target: iconName });
  }

  @Post("icons/:name/rename")
  @RequirePermission(Permissions.iconsManage)
  public async rename(@Param("name") iconName: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<{ updated: number }> {
    const input = parseInput(renameSchema, body);
    const result = await this.icons.rename(parseInput(name, iconName), input.name, input.updateEntries);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "icons.rename", target: input.name, details: { from: iconName, entriesUpdated: result.updated } });
    return result;
  }

  @Delete("icons/:name")
  @RequirePermission(Permissions.iconsManage)
  public async remove(@Param("name") iconName: string, @CurrentRequest() request: Request): Promise<{ usedBy: readonly string[] }> {
    const result = await this.icons.delete(parseInput(name, iconName));
    await this.audit.record({ actor: await this.principals.resolve(request), action: "icons.delete", target: iconName, details: { usedBy: result.usedBy.length } });
    return result;
  }
}
