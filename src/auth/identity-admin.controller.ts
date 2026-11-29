/**
 * Purpose: Admin routes for identity settings: the identity mode and OIDC providers with their group mappings.
 * Responsibilities: Validate input, call IdentitySettingsService/OidcProviderService, and audit changes.
 * Public APIs: IdentityAdminController (under /api/admin)
 * Dependencies: @nestjs/common, zod, ./identity-settings.service, ./oidc/oidc-provider.service, ../audit
 * Notes: All routes need settings.manage. Client secrets are write-only.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { IDENTITY_MODES, type IdentityMode } from "./identity-mode.js";
import { IdentitySettingsService } from "./identity-settings.service.js";
import { OidcProviderService, providerInputSchema, type OidcProviderView } from "./oidc/oidc-provider.service.js";
import { PrincipalResolver } from "./principal-resolver.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";

const id = z.uuid();
const modeSchema = z.object({ mode: z.enum(IDENTITY_MODES) }).strict();
const mappingsSchema = z.object({
  mappings: z.array(z.object({ externalGroup: z.string().trim().min(1).max(255), groupId: z.uuid() }).strict()).max(500),
}).strict();

@Controller("api/admin")
@RequirePermission(Permissions.settingsManage)
export class IdentityAdminController {
  public constructor(
    @Inject(IdentitySettingsService) private readonly identity: IdentitySettingsService,
    @Inject(OidcProviderService) private readonly providers: OidcProviderService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get("identity-mode")
  public async mode(): Promise<{ mode: IdentityMode }> {
    return { mode: await this.identity.read() };
  }

  @Put("identity-mode")
  @HttpCode(204)
  public async setMode(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const { mode } = parseInput(modeSchema, body);
    const actor = await this.principals.resolve(request);
    if (actor.kind !== "user") {
      throw new Error("Guard let a guest through to a settings route.");
    }
    await this.identity.change(mode, actor);
    await this.audit.record({ actor, action: "settings.identityMode.update", details: { mode } });
  }

  @Get("oidc-providers")
  public async list(): Promise<OidcProviderView[]> {
    return this.providers.list();
  }

  @Post("oidc-providers")
  public async create(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ id: string }> {
    const input = parseInput(providerInputSchema, body);
    const created = await this.providers.create(input);
    await this.record(request, "settings.oidcProvider.create", created, { slug: input.slug, issuer: input.issuer });
    return { id: created };
  }

  @Put("oidc-providers/:id")
  @HttpCode(204)
  public async update(@Param("id") providerId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(providerInputSchema, body);
    await this.providers.update(parseInput(id, providerId), input);
    await this.record(request, "settings.oidcProvider.update", providerId, { slug: input.slug, issuer: input.issuer, secretChanged: input.clientSecret !== undefined });
  }

  @Delete("oidc-providers/:id")
  @HttpCode(204)
  public async remove(@Param("id") providerId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.providers.delete(parseInput(id, providerId));
    await this.record(request, "settings.oidcProvider.delete", providerId);
  }

  @Put("oidc-providers/:id/mappings")
  @HttpCode(204)
  public async setMappings(@Param("id") providerId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(mappingsSchema, body);
    await this.providers.setMappings(parseInput(id, providerId), input.mappings, await this.permissions.effectiveFor(await this.principals.resolve(request)));
    await this.record(request, "settings.oidcProvider.mappings", providerId, { count: input.mappings.length });
  }

  private async record(request: Request, action: string, target: string, details?: Record<string, unknown>): Promise<void> {
    await this.audit.record({ actor: await this.principals.resolve(request), action, target, ...(details === undefined ? {} : { details }) });
  }
}
