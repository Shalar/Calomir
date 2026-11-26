/**
 * Purpose: HTTP routes for local sign-in, sign-out and "who am I".
 * Responsibilities: Validate input, call LocalLoginService, manage the cookie, and audit each outcome.
 * Public APIs: AuthController (POST /api/auth/login, POST /api/auth/logout, GET /api/me)
 * Dependencies: @nestjs/common, zod, ./local-login.service, ./principal-resolver, ../audit/audit-log
 * Notes: All three are public: guests must be able to sign in and to ask who they are.
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { UnauthenticatedError } from "../errors/app-errors.js";
import { clientInfoOf } from "../http/client-info.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { Public } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { LocalLoginService } from "./local-login.service.js";
import { PrincipalResolver } from "./principal-resolver.js";
import { clearSessionCookie, writeSessionCookie } from "./session-cookie.js";
import { SessionService } from "./session-service.js";

const loginSchema = z.object({
  username: z.string().trim().min(1).max(128),
  password: z.string().min(1).max(1024),
}).strict();

export interface MeResponse {
  readonly principal:
    | { readonly kind: "guest" }
    | { readonly kind: "user"; readonly id: string; readonly username: string; readonly displayName: string };
  readonly permissions: readonly string[];
}

@Controller("api")
export class AuthController {
  public constructor(
    @Inject(LocalLoginService) private readonly localLogin: LocalLoginService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(PermissionResolver) private readonly permissions: PermissionResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Public()
  @Post("auth/login")
  @HttpCode(200)
  public async login(@Body() body: unknown, @CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<MeResponse> {
    const input = parseInput(loginSchema, body);
    const client = clientInfoOf(request);
    try {
      const result = await this.localLogin.login(input.username, input.password, client);
      writeSessionCookie(request, response, result.token);
      const principal = { kind: "user", userId: result.user.id, username: result.user.username, displayName: result.user.displayName, sessionId: "" } as const;
      await this.audit.record({ actor: principal, action: "auth.login", target: result.user.id, details: { method: "local" }, ...AuthController.ip(client.ipAddress) });
      return await this.describe(principal);
    } catch (error: unknown) {
      if (error instanceof UnauthenticatedError) {
        await this.audit.record({ actor: { kind: "guest" }, action: "auth.login.failed", target: input.username, details: { method: "local" }, ...AuthController.ip(client.ipAddress) });
      }
      throw error;
    }
  }

  @Public()
  @Post("auth/logout")
  @HttpCode(204)
  public async logout(@CurrentRequest() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const principal = await this.principals.resolve(request);
    if (principal.kind === "user") {
      await this.sessions.revoke(principal.sessionId);
      await this.audit.record({ actor: principal, action: "auth.logout", ...AuthController.ip(request.ip) });
    }
    clearSessionCookie(request, response);
  }

  @Public()
  @Get("me")
  public async me(@CurrentRequest() request: Request): Promise<MeResponse> {
    return this.describe(await this.principals.resolve(request));
  }

  private async describe(principal: Awaited<ReturnType<PrincipalResolver["resolve"]>>): Promise<MeResponse> {
    const effective = await this.permissions.effectiveFor(principal);
    return {
      principal: principal.kind === "guest"
        ? { kind: "guest" }
        : { kind: "user", id: principal.userId, username: principal.username, displayName: principal.displayName },
      permissions: effective.list(),
    };
  }

  private static ip(ipAddress: string | undefined): { ipAddress?: string } {
    return ipAddress === undefined ? {} : { ipAddress };
  }
}
