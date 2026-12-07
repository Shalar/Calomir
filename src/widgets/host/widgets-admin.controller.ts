/**
 * Purpose: Admin routes for the widgets on Home.
 * Responsibilities: List, create, update, move and delete widgets; list a widget's scopes and replace its scope rules;
 *                   test a service entry; list secrets, groups and people (names only) to choose from; show a
 *                   widget's storage use and clear it (everyone's or one user's), and its shared storage's. Audited.
 * Public APIs: WidgetsAdminController
 * Dependencies: @nestjs/common, zod, ../../audit, ../../events/change-feed, ../../secrets/secret-store.service,
 *               ./widget-admin.service, ./widget-schemas
 * Notes: Needs widgets.manage. Settings are audited by field name only. Secret values never pass through here:
 *        entries reference secrets by id, and the test returns only whether it worked.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../../audit/audit-log.js";
import { PrincipalResolver } from "../../auth/principal-resolver.js";
import { DatabaseHandle } from "../../db/database-handle.js";
import { ChangeFeed } from "../../events/change-feed.js";
import { listGroupNames, type GroupName } from "../../permissions/group-names.js";
import { listPeople, type PersonName } from "../../permissions/people-names.js";
import { CurrentRequest } from "../../permissions/current-request.js";
import { Permissions } from "../../permissions/permission-catalog.js";
import type { Principal } from "../../permissions/principal.js";
import { RequirePermission } from "../../permissions/route-access.js";
import { SecretStoreService, type SecretChoice } from "../../secrets/secret-store.service.js";
import { parseInput } from "../../validation/parse-input.js";
import { serviceTestSchema, WidgetAdminService, type AdminWidgetView, type ScopeSection } from "./widget-admin.service.js";
import { scopeRulesSchema, widgetCreateSchema, widgetMoveSchema, widgetUpdateSchema } from "./widget-schemas.js";
import { WidgetStorageService, type StorageUsage } from "./widget-storage.service.js";
import { SharedStorageService, type SharedStorageUsage } from "./shared-storage.service.js";

const id = z.uuid();

@Controller("api/admin/widgets")
@RequirePermission(Permissions.widgetsManage)
export class WidgetsAdminController {
  public constructor(
    @Inject(WidgetAdminService) private readonly widgets: WidgetAdminService,
    @Inject(SecretStoreService) private readonly secrets: SecretStoreService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(ChangeFeed) private readonly feed: ChangeFeed,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(WidgetStorageService) private readonly storage: WidgetStorageService,
    @Inject(SharedStorageService) private readonly shared: SharedStorageService,
  ) {}

  @Get()
  public async list(): Promise<AdminWidgetView[]> {
    return this.widgets.list();
  }

  @Get("groups")
  public async groups(): Promise<GroupName[]> {
    return listGroupNames(this.database.fork());
  }

  /** People for the pickers that can name individual users (names and ids only). */
  @Get("people")
  public async people(): Promise<PersonName[]> {
    return listPeople(this.database.fork());
  }

  @Get("secrets")
  public async secretChoices(): Promise<SecretChoice[]> {
    return this.secrets.choices();
  }

  @Post()
  public async create(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ id: string }> {
    const input = parseInput(widgetCreateSchema, body);
    const created = await this.widgets.create(input);
    await this.changed(request, "widget.create", created, { type: input.type, title: input.title });
    return { id: created };
  }

  @Put(":id")
  @HttpCode(204)
  public async update(@Param("id") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(widgetUpdateSchema, body);
    await this.widgets.update(parseInput(id, widgetId), input);
    await this.changed(request, "widget.update", widgetId, {
      fields: Object.keys(input).filter((key) => key !== "version"),
      ...(input.storagePerUser === undefined ? {} : { storagePerUser: input.storagePerUser }),
      ...(input.storageTotal === undefined ? {} : { storageTotal: input.storageTotal }),
    });
  }

  @Post(":id/move")
  @HttpCode(204)
  public async move(@Param("id") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(widgetMoveSchema, body);
    await this.widgets.move(parseInput(id, widgetId), input.afterId);
    await this.changed(request, "widget.move", widgetId, { afterId: input.afterId });
  }

  @Delete(":id")
  @HttpCode(204)
  public async remove(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.widgets.delete(parseInput(id, widgetId));
    await this.changed(request, "widget.delete", widgetId);
  }

  @Get(":id/scopes")
  public async scopes(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<ScopeSection[]> {
    return this.widgets.scopes(parseInput(id, widgetId), await this.principals.resolve(request));
  }

  @Put(":id/scope-rules")
  @HttpCode(204)
  public async scopeRules(@Param("id") widgetId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(scopeRulesSchema, body);
    const saved = await this.widgets.setScopeRules(parseInput(id, widgetId), input.rules, await this.principals.resolve(request));
    await this.changed(request, "widget.scopeRules", widgetId, { rules: saved.kept, pruned: saved.pruned });
  }

  /** How much storage the widget uses, in total and per user (with names). */
  @Get(":id/storage")
  public async storageUsage(@Param("id") widgetId: string): Promise<StorageUsage & { readonly users: readonly { readonly userId: string; readonly name: string; readonly used: number }[] }> {
    const usage = await this.storage.usage(parseInput(id, widgetId));
    const people = new Map((await listPeople(this.database.fork())).map((person) => [person.id, person.displayName]));
    return { ...usage, users: usage.users.map((user) => ({ ...user, name: people.get(user.userId) ?? "?" })) };
  }

  /** Deletes everyone's stored data in the widget, or one user's (?user=<id>). */
  @Delete(":id/storage")
  @HttpCode(200)
  public async storageClear(@Param("id") widgetId: string, @Query("user") user: unknown, @CurrentRequest() request: Request): Promise<{ readonly removed: number }> {
    const userId = user === undefined ? undefined : parseInput(id, user);
    const removed = await this.storage.clear(parseInput(id, widgetId), userId);
    await this.changed(request, "widget.storageClear", widgetId, { ...(userId === undefined ? { everyone: true } : { user: userId }), removed });
    return { removed };
  }

  /** How much of its shared storage the widget uses. */
  @Get(":id/shared-storage")
  public async sharedUsage(@Param("id") widgetId: string): Promise<SharedStorageUsage> {
    const widget = parseInput(id, widgetId);
    return this.shared.usage(widget, await this.widgets.sharedStorageSize(widget));
  }

  /** Deletes everything in the widget's shared storage. */
  @Delete(":id/shared-storage")
  @HttpCode(200)
  public async sharedClear(@Param("id") widgetId: string, @CurrentRequest() request: Request): Promise<{ readonly removed: number }> {
    const widget = parseInput(id, widgetId);
    await this.widgets.sharedStorageSize(widget);
    const removed = await this.shared.clear(widget);
    await this.changed(request, "widget.sharedStorageClear", widgetId, { removed });
    return { removed };
  }

  @Post("service-test")
  @HttpCode(200)
  public async test(@Body() body: unknown): Promise<{ readonly ok: true }> {
    return this.widgets.testService(parseInput(serviceTestSchema, body));
  }

  private async changed(request: Request, action: string, target: string, details?: Record<string, unknown>): Promise<void> {
    this.feed.poke();
    const actor: Principal = await this.principals.resolve(request);
    await this.audit.record({ actor, action, target, ...(details === undefined ? {} : { details }) });
  }
}
