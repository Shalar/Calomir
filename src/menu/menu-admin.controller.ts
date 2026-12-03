/**
 * Purpose: Admin routes for editing the menu.
 * Responsibilities: Validate input, call MenuAdminService, audit every change, and nudge open streams; list groups
 *                   and people (names only) for the who-sees-it pickers.
 * Public APIs: MenuAdminController (under /api/admin/menu)
 * Dependencies: @nestjs/common, zod, ./menu-admin.service, ./menu-schemas, ../events/change-feed, ../audit
 * Notes: All routes need menu.manage. Hiding an item doesn't secure the service behind it; the editor says so.
 *        After a save, framing is checked and the icon grabbed in the background.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Logger, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import type { FrameStatus } from "../db/entities/menu-item.entity.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { ChangeFeed } from "../events/change-feed.js";
import { listGroupNames, type GroupName } from "../permissions/group-names.js";
import { listPeople, type PersonName } from "../permissions/people-names.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { MenuAdminService } from "./menu-admin.service.js";
import { menuEntryCreateSchema, menuEntryUpdateSchema, menuMoveSchema } from "./menu-schemas.js";
import type { AdminMenu } from "./menu-types.js";

const id = z.uuid();

@Controller("api/admin/menu")
@RequirePermission(Permissions.menuManage)
export class MenuAdminController {
  private readonly logger = new Logger(MenuAdminController.name);

  public constructor(
    @Inject(MenuAdminService) private readonly menu: MenuAdminService,
    @Inject(ChangeFeed) private readonly feed: ChangeFeed,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
  ) {}

  /** Group names for the allowed/denied pickers (no group admin permission needed). */
  @Get("groups")
  public async groups(): Promise<GroupName[]> {
    return listGroupNames(this.database.fork());
  }

  /** People for the pickers that can name individual users (names and ids only). */
  @Get("people")
  public async people(): Promise<PersonName[]> {
    return listPeople(this.database.fork());
  }

  @Get()
  public async tree(): Promise<AdminMenu> {
    return this.menu.tree();
  }

  @Post("entries")
  public async create(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ id: string }> {
    const input = parseInput(menuEntryCreateSchema, body);
    const iconReady = await this.menu.prewarmIcon({ icon: input.icon, url: input.kind === "item" ? input.url : undefined });
    const created = await this.menu.create(input);
    await this.changed(request, "menu.create", created, { kind: input.kind, label: input.label });
    this.refreshInBackground(created, request, { framing: input.kind === "item", icon: !iconReady });
    return { id: created };
  }

  @Put("entries/:id")
  @HttpCode(204)
  public async update(@Param("id") entryId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(menuEntryUpdateSchema, body);
    const iconReady = await this.menu.prewarmIcon(input, parseInput(id, entryId));
    await this.menu.update(parseInput(id, entryId), input);
    await this.changed(request, "menu.update", entryId, { fields: Object.keys(input).filter((key) => key !== "version") });
    this.refreshInBackground(entryId, request, { framing: input.url !== undefined, icon: !iconReady });
  }

  @Post("entries/:id/move")
  @HttpCode(204)
  public async move(@Param("id") entryId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(menuMoveSchema, body);
    await this.menu.move(parseInput(id, entryId), input);
    await this.changed(request, "menu.move", entryId, { parentId: input.parentId, afterId: input.afterId });
  }

  @Delete("entries/:id")
  @HttpCode(204)
  public async remove(@Param("id") entryId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.menu.delete(parseInput(id, entryId));
    await this.changed(request, "menu.delete", entryId);
  }

  @Post("entries/:id/frame-check")
  public async frameCheck(@Param("id") entryId: string, @CurrentRequest() request: Request): Promise<{ frameStatus: FrameStatus }> {
    const frameStatus = await this.menu.checkFraming(parseInput(id, entryId), MenuAdminController.origin(request));
    this.feed.poke();
    return { frameStatus };
  }

  /**
   * After a save: check framing and/or grab an icon the save didn't wait for (a slow fetch), then nudge open
   * streams. Never blocks the response.
   */
  private refreshInBackground(entryId: string, request: Request, what: { readonly framing: boolean; readonly icon: boolean }): void {
    const origin = MenuAdminController.origin(request);
    const work = async (): Promise<void> => {
      if (what.icon) {
        await this.menu.warmIcon(entryId);
      }
      if (what.framing) {
        await this.menu.checkFraming(entryId, origin);
      }
    };
    if (!what.framing && !what.icon) {
      return;
    }
    void work()
      .then(() => { this.feed.poke(); })
      .catch((error: unknown) => {
        this.logger.warn(`Background check failed: ${error instanceof Error ? error.constructor.name : "unknown error"}`);
      });
  }

  private async changed(request: Request, action: string, target: string, details?: Record<string, unknown>): Promise<void> {
    this.feed.poke();
    await this.audit.record({ actor: await this.principals.resolve(request), action, target, ...(details === undefined ? {} : { details }) });
  }

  private static origin(request: Request): string {
    return `${request.protocol}://${request.host}`;
  }
}
