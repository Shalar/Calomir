/**
 * Purpose: The global NestJS guard for normal mode: every route is denied unless it declares access.
 * Responsibilities: Read the route's declaration, resolve the principal from the session, and check
 *                   sign-in or effective permissions. Guests get 401, signed-in users without the permission 403.
 * Public APIs: PermissionGuard
 * Dependencies: @nestjs/common, ./route-access, ./permission-resolver, ../auth/principal-resolver
 * Notes: Setup-token routes don't exist in normal mode, so a setupToken declaration is denied here.
 *        A user who must change their password or set up two-factor sign-in gets 403 action_required on
 *        every route not marked @AllowWhileActionsPending(). While a session previews someone else's view
 *        ("See as"), every request that could change something is refused unless marked @AllowDuringPreview().
 */
import { Inject, Injectable, Logger, type CanActivate, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { RequiredActionsService } from "../auth/required-actions.js";
import { ActionRequiredError, ForbiddenError, UnauthenticatedError } from "../errors/app-errors.js";
import { PermissionResolver } from "./permission-resolver.js";
import { allowsDuringPreview, allowsWhileActionsPending, readRouteAccess } from "./route-access.js";

@Injectable()
export class PermissionGuard implements CanActivate {
  private readonly logger = new Logger(PermissionGuard.name);

  public constructor(
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(RequiredActionsService) private readonly requiredActions: RequiredActionsService,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = readRouteAccess(context.getHandler(), context.getClass());
    if (access === undefined || access.kind === "setupToken") {
      this.logger.error(`Denied ${context.getClass().name}.${context.getHandler().name}: route has no access declaration.`);
      throw new ForbiddenError("This route is not available.");
    }
    const request = context.switchToHttp().getRequest<Request>();
    const principal = await this.principals.resolve(request);
    if (principal.kind === "user" && !allowsWhileActionsPending(context.getHandler(), context.getClass())) {
      const pending = await this.requiredActions.for(principal);
      if (pending.actions.length > 0) {
        throw new ActionRequiredError(pending.actions.includes("changePassword")
          ? "Change your password before continuing."
          : "Set up two-factor sign-in before continuing.");
      }
    }
    // "See as" is read only: nothing changes, opens or is sent while it's on (stopping it and signing out aside).
    if (principal.kind === "user" && principal.preview !== undefined && !["GET", "HEAD"].includes(request.method)
      && !allowsDuringPreview(context.getHandler(), context.getClass())) {
      throw new ForbiddenError("You're previewing someone else's view. Stop previewing to make changes.");
    }
    if (access.kind === "public") {
      return true;
    }
    if (access.kind === "signedIn") {
      if (principal.kind === "guest") {
        throw new UnauthenticatedError("Sign in to continue.");
      }
      return true;
    }
    const effective = await this.permissions.effectiveFor(principal);
    if (effective.has(access.permission)) {
      return true;
    }
    if (principal.kind === "guest") {
      throw new UnauthenticatedError("Sign in to continue.");
    }
    throw new ForbiddenError("You don't have permission to do that.");
  }
}
