/**
 * Purpose: The global guard for setup mode.
 * Responsibilities: Allow @Public() routes, require a matching X-Setup-Token for @RequireSetupToken()
 *                   routes, and deny everything else (including permission routes, which need normal mode).
 * Public APIs: SetupTokenGuard, SETUP_TOKEN_HEADER
 * Dependencies: @nestjs/common, ../permissions/route-access, ../setup/setup-flow
 * Notes: The token comes only from the header, never the URL, so it doesn't end up in proxy logs.
 */
import { Inject, Injectable, type CanActivate, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { ForbiddenError, UnauthenticatedError } from "../errors/app-errors.js";
import { readRouteAccess } from "../permissions/route-access.js";
import { SetupFlow } from "../setup/setup-flow.js";

export const SETUP_TOKEN_HEADER = "x-setup-token";

@Injectable()
export class SetupTokenGuard implements CanActivate {
  public constructor(@Inject(SetupFlow) private readonly flow: SetupFlow) {}

  public canActivate(context: ExecutionContext): boolean {
    const access = readRouteAccess(context.getHandler(), context.getClass());
    if (access?.kind === "public") {
      return true;
    }
    if (access?.kind !== "setupToken") {
      throw new ForbiddenError("This route is not available during setup.");
    }
    const header = context.switchToHttp().getRequest<Request>().headers[SETUP_TOKEN_HEADER];
    if (!this.flow.token.matches(typeof header === "string" ? header : undefined)) {
      throw new UnauthenticatedError("A valid setup token is required. It is printed in the server logs.");
    }
    return true;
  }
}
