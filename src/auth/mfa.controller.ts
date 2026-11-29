/**
 * Purpose: Self-service routes for a signed-in local user's TOTP second factor.
 * Responsibilities: Status, start enrolment, confirm (returns recovery codes once), and turn off with a current code.
 * Public APIs: MfaController (under /api/me/mfa)
 * Dependencies: @nestjs/common, zod, ./mfa.service, ./principal-resolver, ../audit
 * Notes: Requires sign-in only; everyone manages their own factor. Admins reset others' factors via /api/admin/users.
 */
import { Body, Controller, Delete, Get, HttpCode, Inject, Post } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { UnauthenticatedError } from "../errors/app-errors.js";
import { CurrentRequest } from "../permissions/current-request.js";
import type { UserPrincipal } from "../permissions/principal.js";
import { AllowWhileActionsPending, RequireSignIn } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { MfaService, type MfaEnrollment, type MfaStatus } from "./mfa.service.js";
import { PrincipalResolver } from "./principal-resolver.js";

const codeSchema = z.object({ code: z.string().trim().min(1).max(32) }).strict();

@Controller("api/me/mfa")
@AllowWhileActionsPending()
@RequireSignIn()
export class MfaController {
  public constructor(
    @Inject(MfaService) private readonly mfa: MfaService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get()
  public async status(@CurrentRequest() request: Request): Promise<MfaStatus> {
    return this.mfa.status((await this.user(request)).userId);
  }

  @Post("enrollment")
  public async begin(@CurrentRequest() request: Request): Promise<MfaEnrollment> {
    return this.mfa.beginEnrollment((await this.user(request)).userId);
  }

  @Post("confirmation")
  public async confirm(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ recoveryCodes: string[] }> {
    const user = await this.user(request);
    const recoveryCodes = await this.mfa.confirm(user.userId, parseInput(codeSchema, body).code);
    await this.audit.record({ actor: user, action: "auth.mfa.enable", target: user.userId });
    return { recoveryCodes };
  }

  @Delete()
  @HttpCode(204)
  public async disable(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const user = await this.user(request);
    if (!(await this.mfa.verifyForSignIn(user.userId, parseInput(codeSchema, body).code))) {
      throw new UnauthenticatedError("That code isn't right.");
    }
    await this.mfa.disable(user.userId);
    await this.audit.record({ actor: user, action: "auth.mfa.disable", target: user.userId });
  }

  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new UnauthenticatedError("Sign in to continue.");
    }
    return principal;
  }
}
