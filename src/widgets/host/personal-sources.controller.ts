/**
 * Purpose: Admin routes for people's own sources in widgets.
 * Responsibilities: GET /api/admin/secrets/personal (every working source; Manage secrets) and
 *                   GET /api/admin/users/:userId/widget-sources (one person's; Manage users); DELETE on each to stop a
 *                   source, wiping its address and credential. Audited as personalSource.remove with the pseudonym.
 * Public APIs: PersonalSourcesController
 * Dependencies: @nestjs/common, ../../audit, ../../auth/principal-resolver, ../../permissions, ./personal-sources.service
 * Notes: Admins see pseudonyms, kinds, origins and dates, never owners' names for their sources, paths or credentials.
 */
import { Controller, Delete, Get, HttpCode, Inject, Param } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../../audit/audit-log.js";
import { NotFoundError } from "../../errors/app-errors.js";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import { RequirePermission } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { PersonalSourcesService, type AdminSourceView } from "./personal-sources.service.js";

const id = z.uuid();

@Controller("api/admin")
export class PersonalSourcesController {
  public constructor(
    @Inject(PersonalSourcesService) private readonly sources: PersonalSourcesService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get("secrets/personal")
  @RequirePermission(Permissions.secretsManage)
  public async all(): Promise<AdminSourceView[]> {
    return this.sources.adminList({});
  }

  @Delete("secrets/personal/:sourceId")
  @RequirePermission(Permissions.secretsManage)
  @HttpCode(204)
  public async removeAny(@Param("sourceId") sourceId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.remove(parseInput(id, sourceId), request);
  }

  @Get("users/:userId/widget-sources")
  @RequirePermission(Permissions.usersManage)
  public async ofUser(@Param("userId") userId: string): Promise<AdminSourceView[]> {
    return this.sources.adminList({ userId: parseInput(id, userId) });
  }

  @Delete("users/:userId/widget-sources/:sourceId")
  @RequirePermission(Permissions.usersManage)
  @HttpCode(204)
  public async removeOfUser(@Param("userId") userId: string, @Param("sourceId") sourceId: string, @CurrentRequest() request: Request): Promise<void> {
    const owner = parseInput(id, userId);
    if (!(await this.sources.adminList({ userId: owner })).some((source) => source.id === sourceId)) {
      throw new NotFoundError("Source not found.");
    }
    await this.remove(parseInput(id, sourceId), request);
  }

  private async remove(sourceId: string, request: Request): Promise<void> {
    const removed = await this.sources.adminRemove(sourceId);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "personalSource.remove", target: sourceId,
      details: { pseudonym: removed.pseudonym, widget: removed.widgetId, user: removed.userId, origin: removed.origin } });
  }
}
