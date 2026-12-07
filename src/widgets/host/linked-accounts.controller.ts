/**
 * Purpose: Admin routes for linked service accounts: a user's, and a widget's (for its people views).
 * Responsibilities: GET/PUT /api/admin/users/:userId/linked-accounts and DELETE .../:linkId (users.manage);
 *                   GET/PUT /api/admin/widgets/:widgetId/linked-accounts, POST .../by-email (link by matching emails)
 *                   and DELETE .../:linkId (widgets.manage).
 *                   Audited.
 * Public APIs: LinkedAccountsController, WidgetLinkedAccountsController
 * Dependencies: @nestjs/common, zod, ../../audit, ./linked-account-store, ./widget-schemas
 * Notes: Users can't link accounts themselves. The external id isn't audited: it can name the person.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../../audit/audit-log.js";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import { RequirePermission } from "../../permissions/route-access.js";
import { parseInput } from "../../validation/parse-input.js";
import { LinkedAccountStore, type LinkedAccountView } from "./linked-account-store.js";
import { EmailLinksService, type EmailLinkResult } from "./email-links.service.js";
import { linkedAccountSchema, widgetLinkSchema } from "./widget-schemas.js";

const id = z.uuid();

@Controller("api/admin/users/:userId/linked-accounts")
@RequirePermission(Permissions.usersManage)
export class LinkedAccountsController {
  public constructor(
    @Inject(LinkedAccountStore) private readonly links: LinkedAccountStore,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get()
  public async list(@Param("userId") userId: string): Promise<LinkedAccountView[]> {
    return this.links.list(parseInput(id, userId));
  }

  @Put()
  @HttpCode(204)
  public async set(@Param("userId") userId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(linkedAccountSchema, body);
    await this.links.set(parseInput(id, userId), input.widgetId, input.serviceEntryId, input.externalId);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "user.linkedAccount.set", target: userId, details: { widgetId: input.widgetId, serviceEntryId: input.serviceEntryId } });
  }

  @Delete(":linkId")
  @HttpCode(204)
  public async remove(@Param("userId") userId: string, @Param("linkId") linkId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.links.remove(parseInput(id, userId), parseInput(id, linkId));
    await this.audit.record({ actor: await this.principals.resolve(request), action: "user.linkedAccount.remove", target: userId });
  }
}

@Controller("api/admin/widgets/:widgetId/linked-accounts")
@RequirePermission(Permissions.widgetsManage)
export class WidgetLinkedAccountsController {
  public constructor(
    @Inject(EmailLinksService) private readonly emailLinks: EmailLinksService,
    @Inject(LinkedAccountStore) private readonly links: LinkedAccountStore,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get()
  public async list(@Param("widgetId") widgetId: string): Promise<(LinkedAccountView & { readonly userId: string })[]> {
    return this.links.listForWidget(parseInput(id, widgetId));
  }

  @Put()
  @HttpCode(204)
  public async set(@Param("widgetId") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(widgetLinkSchema, body);
    await this.links.set(input.userId, parseInput(id, widgetId), input.serviceEntryId, input.externalId);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "widget.linkedAccount.set", target: widgetId, details: { userId: input.userId, serviceEntryId: input.serviceEntryId } });
  }

  /** Links people whose trusted email matches one of the service's accounts, where nothing is linked yet. */
  @Post("by-email")
  @HttpCode(200)
  public async byEmail(@Param("widgetId") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<EmailLinkResult> {
    const input = parseInput(z.object({ serviceEntryId: z.uuid() }).strict(), body);
    const actor = await this.principals.resolve(request);
    const result = await this.emailLinks.linkByEmail(actor, parseInput(id, widgetId), input.serviceEntryId);
    await this.audit.record({ actor, action: "widget.linkedAccount.byEmail", target: widgetId, details: { serviceEntryId: input.serviceEntryId, linked: result.linked, ambiguous: result.ambiguous } });
    return result;
  }

  @Delete(":linkId")
  @HttpCode(204)
  public async remove(@Param("widgetId") widgetId: string, @Param("linkId") linkId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.links.removeFromWidget(parseInput(id, widgetId), parseInput(id, linkId));
    await this.audit.record({ actor: await this.principals.resolve(request), action: "widget.linkedAccount.remove", target: widgetId });
  }
}
