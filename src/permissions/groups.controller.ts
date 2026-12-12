/**
 * Purpose: Admin routes for the permission graph: groups, inheritance edges, grants, local members, and explanations.
 * Responsibilities: Validate input, call GroupAdminService/GroupGraphService/PermissionResolver, and audit changes.
 * Public APIs: GroupsController (under /api/admin)
 * Dependencies: @nestjs/common, zod, ../config/experiments, ./group-admin.service, ./group-graph.service, ./permission-resolver, ../audit
 * Notes: All routes need groups.manage. The Graph view is experimental (CALOMIR_EXPERIMENTAL_GROUP_GRAPH): the
 *        group-graph route only tells the page whether to offer it; the graph is drawn from the groups list.
 *        Below Full administrator, users can only grant, revoke, pass on and take away
 *        (through members and inheritance) permissions they hold themselves.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { EXPERIMENTS, type Experiments } from "../config/experiments.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";
import { NotFoundError } from "../errors/app-errors.js";
import { parseInput } from "../validation/parse-input.js";
import { CurrentRequest } from "./current-request.js";
import { GroupAdminService, type GroupSummary } from "./group-admin.service.js";
import type { EffectivePermissions } from "./effective-permissions.js";
import { GroupGraphService } from "./group-graph.service.js";
import { PERMISSION_CATALOG, Permissions, type PermissionInfo, type PermissionName } from "./permission-catalog.js";
import { PermissionResolver, type PermissionExplanation } from "./permission-resolver.js";
import { RequirePermission } from "./route-access.js";

const id = z.uuid();
const permissionName = z.enum(Object.values(Permissions) as [PermissionName, ...PermissionName[]]);
const createSchema = z.object({
  key: z.string().trim().min(1).max(64).regex(/^[a-z0-9-]+$/, "Use lowercase letters, digits and '-'."),
  name: z.string().trim().min(1).max(128),
  description: z.string().trim().max(512).optional(),
}).strict();
const updateSchema = createSchema.omit({ key: true });

@Controller("api/admin")
@RequirePermission(Permissions.groupsManage)
export class GroupsController {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(GroupAdminService) private readonly groups: GroupAdminService,
    @Inject(GroupGraphService) private readonly graph: GroupGraphService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(EXPERIMENTS) private readonly experiments: Experiments,
  ) {}

  /** Every permission with a title and description, in display order. */
  @Get("permissions")
  public catalog(): readonly PermissionInfo[] {
    return PERMISSION_CATALOG;
  }

  /** Whether the Groups screen offers its experimental Graph view. */
  @Get("group-graph")
  public groupGraph(): { enabled: boolean } {
    return { enabled: this.experiments.groupGraph };
  }

  @Get("groups")
  public async list(): Promise<GroupSummary[]> {
    return this.groups.list();
  }

  @Post("groups")
  public async create(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ id: string }> {
    const input = parseInput(createSchema, body);
    const created = await this.groups.create(input.key, input.name, input.description);
    await this.record(request, "groups.create", created, { key: input.key });
    return { id: created };
  }

  @Patch("groups/:id")
  @HttpCode(204)
  public async update(@Param("id") groupId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(updateSchema, body);
    await this.groups.update(parseInput(id, groupId), input.name, input.description);
    await this.record(request, "groups.update", groupId);
  }

  @Delete("groups/:id")
  @HttpCode(204)
  public async remove(@Param("id") groupId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.groups.delete(parseInput(id, groupId), await this.actor(request));
    await this.record(request, "groups.delete", groupId);
  }

  @Put("groups/:id/parents/:parentId")
  @HttpCode(204)
  public async addParent(@Param("id") child: string, @Param("parentId") parent: string, @CurrentRequest() request: Request): Promise<void> {
    await this.graph.addEdge(parseInput(id, child), parseInput(id, parent), await this.actor(request));
    await this.record(request, "groups.inherit.add", child, { parent });
  }

  @Delete("groups/:id/parents/:parentId")
  @HttpCode(204)
  public async removeParent(@Param("id") child: string, @Param("parentId") parent: string, @CurrentRequest() request: Request): Promise<void> {
    await this.graph.removeEdge(parseInput(id, child), parseInput(id, parent), await this.actor(request));
    await this.record(request, "groups.inherit.remove", child, { parent });
  }

  @Put("groups/:id/permissions/:permission")
  @HttpCode(204)
  public async grant(@Param("id") groupId: string, @Param("permission") permission: string, @CurrentRequest() request: Request): Promise<void> {
    await this.groups.grant(parseInput(id, groupId), parseInput(permissionName, permission), await this.actor(request));
    await this.record(request, "groups.grant", groupId, { permission });
  }

  @Delete("groups/:id/permissions/:permission")
  @HttpCode(204)
  public async revoke(@Param("id") groupId: string, @Param("permission") permission: string, @CurrentRequest() request: Request): Promise<void> {
    await this.groups.revoke(parseInput(id, groupId), parseInput(permissionName, permission), await this.actor(request));
    await this.record(request, "groups.revoke", groupId, { permission });
  }

  @Put("groups/:id/members/:userId")
  @HttpCode(204)
  public async addMember(@Param("id") groupId: string, @Param("userId") userId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.groups.addMember(parseInput(id, groupId), parseInput(id, userId), await this.actor(request));
    await this.record(request, "groups.member.add", groupId, { userId });
  }

  @Delete("groups/:id/members/:userId")
  @HttpCode(204)
  public async removeMember(@Param("id") groupId: string, @Param("userId") userId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.groups.removeMember(parseInput(id, groupId), parseInput(id, userId), await this.actor(request));
    await this.record(request, "groups.member.remove", groupId, { userId });
  }

  @Get("users/:id/explain")
  public async explain(@Param("id") userId: string, @Query() query: unknown): Promise<PermissionExplanation> {
    const permission = parseInput(z.object({ permission: permissionName }), query).permission;
    const user = await this.database.fork().findOne(User, { id: parseInput(id, userId) });
    if (user === null) {
      throw new NotFoundError("User not found.");
    }
    return this.permissions.explain({ kind: "user", userId: user.id, username: user.username, displayName: user.displayName, sessionId: "", sessionMethod: "local" }, permission);
  }

  /** What the acting user holds: they can only hand out (or revoke) these. */
  private async actor(request: Request): Promise<EffectivePermissions> {
    return this.permissions.effectiveFor(await this.principals.resolve(request));
  }

  private async record(request: Request, action: string, target: string, details?: Record<string, unknown>): Promise<void> {
    await this.audit.record({ actor: await this.principals.resolve(request), action, target, ...(details === undefined ? {} : { details }) });
  }
}
