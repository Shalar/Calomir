/**
 * Purpose: "See as": lets an admin preview the dashboard as a group's members, one user, or a signed-out visitor.
 * Responsibilities: POST /api/preview starts a preview on the admin's own session; DELETE /api/preview stops it.
 *                   Checks that the admin may manage that group or user (groups.manage, users.manage) and holds
 *                   every permission the previewed view would carry (delegation: seeing as an administrator needs
 *                   full administrator rights). Both are audited.
 * Public APIs: PreviewController
 * Dependencies: @nestjs/common, express, zod, ../db, ../audit, ../auth/principal-resolver, ./permission-resolver,
 *               ./permission-delegation, ./route-access
 * Notes: Not impersonation: the admin stays signed in as themselves, and nothing of the previewed user's session,
 *        tokens, linked accounts or secrets is used. While previewing, menus and widgets are built for the previewed
 *        audience (PermissionResolver.audienceOf), and the guard refuses every change (except stopping and signing
 *        out), so widgets make no calls to outside services.
 */
import { Body, Controller, Delete, HttpCode, Inject, Post } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { Group, Session, User } from "../db/entities/index.js";
import { ForbiddenError, NotFoundError, UnauthenticatedError } from "../errors/app-errors.js";
import { parseInput } from "../validation/parse-input.js";
import { CurrentRequest } from "./current-request.js";
import { assertActorHolds, permissionsCarriedBy } from "./permission-delegation.js";
import { Permissions } from "./permission-catalog.js";
import { PermissionResolver } from "./permission-resolver.js";
import { GUEST_PRINCIPAL, type UserPrincipal } from "./principal.js";
import { AllowDuringPreview, AllowWhileActionsPending, RequireSignIn } from "./route-access.js";

const startSchema = z.union([
  z.object({ kind: z.literal("group"), id: z.uuid() }).strict(),
  z.object({ kind: z.literal("user"), id: z.uuid() }).strict(),
  z.object({ kind: z.literal("guest") }).strict(),
]);

@Controller("api/preview")
@RequireSignIn()
export class PreviewController {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Post()
  @HttpCode(204)
  public async start(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(startSchema, body);
    const actor = await this.user(request);
    const held = await this.permissions.effectiveFor(actor);
    const em = this.database.fork();
    let carried: Iterable<string>;
    if (input.kind === "group") {
      if (!held.has(Permissions.groupsManage)) {
        throw new ForbiddenError("You need Manage groups to see the dashboard as a group.");
      }
      if ((await em.count(Group, { id: input.id })) === 0) {
        throw new NotFoundError("Group not found.");
      }
      carried = await permissionsCarriedBy(em, input.id);
    } else if (input.kind === "user") {
      if (!held.has(Permissions.usersManage)) {
        throw new ForbiddenError("You need Manage users to see the dashboard as a user.");
      }
      const user = await em.findOne(User, { id: input.id });
      if (user === null) {
        throw new NotFoundError("User not found.");
      }
      carried = (await this.permissions.effectiveFor({ kind: "user", userId: user.id, username: user.username, displayName: user.displayName, sessionId: "", sessionMethod: "local" })).list();
    } else {
      if (!held.has(Permissions.groupsManage) && !held.has(Permissions.usersManage)) {
        throw new ForbiddenError("You need Manage groups or Manage users to see the dashboard as a visitor.");
      }
      carried = (await this.permissions.effectiveFor(GUEST_PRINCIPAL)).list();
    }
    assertActorHolds(held, carried, "preview views with");
    const target = input.kind === "guest" ? null : input.id;
    await em.nativeUpdate(Session, { id: actor.sessionId }, { previewKind: input.kind, previewTarget: target });
    await this.audit.record({ actor, action: "preview.start", ...(target === null ? {} : { target }), details: { kind: input.kind } });
  }

  @Delete()
  @HttpCode(204)
  @AllowDuringPreview()
  @AllowWhileActionsPending()
  public async stop(@CurrentRequest() request: Request): Promise<void> {
    const actor = await this.user(request);
    await this.database.fork().nativeUpdate(Session, { id: actor.sessionId }, { previewKind: null, previewTarget: null });
    if (actor.preview !== undefined) {
      await this.audit.record({ actor, action: "preview.stop", ...(actor.preview.id === null ? {} : { target: actor.preview.id }), details: { kind: actor.preview.kind } });
    }
  }

  /** Previews live on a session row, so the single-user auto sign-in (which has none) can't use them. */
  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user" || principal.sessionId === "") {
      throw new UnauthenticatedError("Sign in with an account to preview other views.");
    }
    return principal;
  }
}
