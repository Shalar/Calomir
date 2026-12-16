/**
 * Purpose: Admin routes for widget packages.
 * Responsibilities: GET /api/admin/widget-packages (installed packages and what each asks for), GET /media-limits (this
 *                   instance's limits on relayed cameras, video and music, for the review), POST (upload a zip,
 *                   base64 in JSON), PUT /:id (enable, approving the current version, or disable), DELETE /:id.
 *                   Audited.
 * Public APIs: WidgetPackagesController
 * Dependencies: @nestjs/common, ../../audit, ../../auth/principal-resolver, ../../config/media-limits,
 *               ./widget-packages.service, ./widget-schemas
 * Notes: Needs widgets.manage. The upload route has a larger JSON body limit (nest-app-factory). Package contents
 *        are untrusted and never logged; only ids and versions are audited.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { AuditLog } from "../../audit/audit-log.js";
import { MEDIA_LIMITS, type MediaLimits } from "../../config/media-limits.js";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import type { UserPrincipal } from "../../permissions/principal.js";
import { RequirePermission } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import type { WidgetManifest } from "./widget-manifest.js";
import { WidgetPackagesService, type PackageView } from "./widget-packages.service.js";
import { packageUploadSchema, widgetTypeSchema } from "./widget-schemas.js";

@Controller("api/admin/widget-packages")
@RequirePermission(Permissions.widgetsManage)
export class WidgetPackagesController {
  public constructor(
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(MEDIA_LIMITS) private readonly mediaLimits: MediaLimits,
  ) {}

  @Get()
  public async list(): Promise<PackageView[]> {
    return this.packages.list();
  }

  /** How much media Calomir relays for widgets: streams per viewer and per widget, and the bandwidth cap (Mbps), if any. */
  @Get("media-limits")
  public limits(): { readonly streamsPerViewer: number; readonly streamsPerWidget: number; readonly maxMbps: number | null } {
    const { streamsPerViewer, streamsPerWidget, maxBytesPerSecond } = this.mediaLimits;
    return { streamsPerViewer, streamsPerWidget, maxMbps: maxBytesPerSecond === undefined ? null : Math.round((maxBytesPerSecond * 8) / 1_000_000) };
  }

  @Post()
  public async upload(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ readonly manifest: WidgetManifest; readonly replaced: boolean }> {
    const input = parseInput(packageUploadSchema, body);
    const actor = await this.user(request);
    const result = await this.packages.install(Buffer.from(input.data, "base64"), actor.userId);
    await this.audit.record({ actor, action: result.replaced ? "widget.package.replace" : "widget.package.install", target: result.manifest.id, details: { version: result.manifest.version } });
    return result;
  }

  @Put(":id")
  @HttpCode(204)
  public async set(@Param("id") id: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(widgetTypeSchema, body);
    const actor = await this.user(request);
    await this.packages.setEnabled(id, input.enabled, actor.userId);
    await this.audit.record({ actor, action: input.enabled ? "widget.package.approve" : "widget.package.disable", target: id, details: { version: this.packages.manifest(id).version } });
  }

  @Delete(":id")
  @HttpCode(204)
  public async remove(@Param("id") id: string, @CurrentRequest() request: Request): Promise<void> {
    await this.packages.remove(id);
    await this.audit.record({ actor: await this.user(request), action: "widget.package.remove", target: id });
  }

  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new Error("Guard let a guest through to an admin route.");
    }
    return principal;
  }
}
