/**
 * Purpose: Admin routes for user accounts.
 * Responsibilities: Validate input, call UserAdminService, and audit every change.
 * Public APIs: UsersController (under /api/admin/users)
 * Dependencies: @nestjs/common, zod, ./user-admin.service, ../audit
 * Notes: Resetting someone's password or two-factor sign-in also needs users.manage.passwords.
 *        All routes need users.manage. Changing a user (anything but listing and creating) also needs every
 *        permission that user holds, so a helper can't take over or lock out a Full administrator.
 *        Passwords are never returned or logged.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { PrincipalResolver } from "./principal-resolver.js";
import { IdpAccountSync } from "./oidc/idp-account-sync.js";
import { SessionService } from "./session-service.js";
import { UserAdminService, type AdminActor, type UserView } from "./user-admin.service.js";
import { emailAddressSchema } from "./email-address.js";

const id = z.uuid();
const createSchema = z.object({
  username: z.string().trim().min(1).max(128).regex(/^[\p{L}\p{N}._@-]+$/u, "Use letters, digits and . _ @ - only."),
  displayName: z.string().trim().min(1).max(256).optional(),
  email: emailAddressSchema.optional(),
  password: z.string().min(1).max(1024),
}).strict();
const updateSchema = z.object({
  displayName: z.string().trim().min(1).max(256).optional(),
  email: emailAddressSchema.nullable().optional(),
  disabled: z.boolean().optional(),
}).strict();
const passwordSchema = z.object({ password: z.string().min(1).max(1024) }).strict();
const mergeSchema = z.object({ intoUserId: z.uuid() }).strict();
const linkSchema = z.object({ providerId: z.uuid(), subject: z.string().min(1).max(255) }).strict();

@Controller("api/admin/users")
@RequirePermission(Permissions.usersManage)
export class UsersController {
  public constructor(
    @Inject(UserAdminService) private readonly users: UserAdminService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(IdpAccountSync) private readonly accounts: IdpAccountSync,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
  ) {}

  /**
   * Merges a single sign-on user into a local user (e.g. after a first sign-in made a second account): the local user
   * takes over the provider account and keeps their groups and settings; the other user is deleted.
   */
  @Post(":id/merge")
  @HttpCode(204)
  public async merge(@Param("id") userId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const source = parseInput(id, userId);
    const input = parseInput(mergeSchema, body);
    await this.accounts.merge(source, input.intoUserId, (await this.actor(request)).permissions);
    await this.sessions.revokeAllFor(input.intoUserId);
    await this.record(request, "users.merge", input.intoUserId, { mergedUser: source });
  }

  /** Every user; `locked` lists what the viewer lacks to change each one. */
  @Get()
  public async list(@CurrentRequest() request: Request): Promise<UserView[]> {
    return this.users.list((await this.actor(request)).permissions);
  }

  @Post()
  public async create(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ id: string }> {
    const input = parseInput(createSchema, body);
    const created = await this.users.createLocal({ username: input.username, displayName: input.displayName ?? input.username, email: input.email, password: input.password });
    await this.record(request, "users.create", created, { username: input.username });
    return { id: created };
  }

  @Patch(":id")
  @HttpCode(204)
  public async update(@Param("id") userId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(updateSchema, body);
    const actor = await this.actor(request);
    await this.users.update(parseInput(id, userId), input, actor);
    await this.record(request, "users.update", userId, { ...input });
  }

  @Put(":id/password")
  @RequirePermission(Permissions.usersManagePasswords)
  @HttpCode(204)
  public async setPassword(@Param("id") userId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    await this.users.setPassword(parseInput(id, userId), parseInput(passwordSchema, body).password, await this.actor(request));
    await this.record(request, "users.password.reset", userId);
  }

  @Delete(":id")
  @HttpCode(204)
  public async remove(@Param("id") userId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.users.delete(parseInput(id, userId), await this.actor(request));
    await this.record(request, "users.delete", userId);
  }

  @Delete(":id/mfa")
  @RequirePermission(Permissions.usersManagePasswords)
  @HttpCode(204)
  public async resetMfa(@Param("id") userId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.users.resetMfa(parseInput(id, userId), await this.actor(request));
    await this.record(request, "users.mfa.reset", userId);
  }

  @Post(":id/identities")
  @HttpCode(204)
  public async link(@Param("id") userId: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(linkSchema, body);
    await this.users.linkIdentity(parseInput(id, userId), input.providerId, input.subject, await this.actor(request));
    await this.record(request, "users.identity.link", userId, { providerId: input.providerId });
  }

  @Delete(":id/identities/:identityId")
  @HttpCode(204)
  public async unlink(@Param("id") userId: string, @Param("identityId") identityId: string, @CurrentRequest() request: Request): Promise<void> {
    await this.users.unlinkIdentity(parseInput(id, userId), parseInput(id, identityId), await this.actor(request));
    await this.record(request, "users.identity.unlink", userId);
  }

  /** The acting admin, from their session, with what they hold. */
  private async actor(request: Request): Promise<AdminActor> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new Error("Guard let a guest through to a users.manage route.");
    }
    return { userId: principal.userId, permissions: await this.permissions.effectiveFor(principal) };
  }

  private async record(request: Request, action: string, target: string, details?: Record<string, unknown>): Promise<void> {
    await this.audit.record({ actor: await this.principals.resolve(request), action, target, ...(details === undefined ? {} : { details }) });
  }
}
