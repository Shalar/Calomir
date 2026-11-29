/**
 * Purpose: A signed-in user's own password: the rules that apply to them, and changing it.
 * Responsibilities: GET /api/me/password-policy returns the user's effective policy (default plus their
 *                   groups' policies); POST /api/me/password changes the password after checking the current
 *                   one, then ends the user's other sessions. Audited.
 * Public APIs: AccountController
 * Dependencies: @nestjs/common, zod, ./user-admin.service, ./principal-resolver, ../audit
 * Notes: Identity comes from the session only. Failed attempts go through the sign-in throttle.
 */
import { Body, Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { VerificationFailedError } from "../errors/app-errors.js";
import { CurrentRequest } from "../permissions/current-request.js";
import type { UserPrincipal } from "../permissions/principal.js";
import { AllowWhileActionsPending, RequireSignIn } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { LoginThrottle } from "./login-throttle.js";
import type { EffectivePasswordPolicy } from "./password-policy.js";
import { PrincipalResolver } from "./principal-resolver.js";
import { UserAdminService } from "./user-admin.service.js";

const changeSchema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(1).max(1024),
}).strict();

@Controller("api/me")
@AllowWhileActionsPending()
@RequireSignIn()
export class AccountController {
  public constructor(
    @Inject(UserAdminService) private readonly users: UserAdminService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(LoginThrottle) private readonly throttle: LoginThrottle,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get("password-policy")
  public async policy(@CurrentRequest() request: Request): Promise<EffectivePasswordPolicy> {
    return this.users.policyFor((await this.user(request)).userId);
  }

  @Post("password")
  @HttpCode(204)
  public async change(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(changeSchema, body);
    const user = await this.user(request);
    this.throttle.assertAllowed(user.username, request.ip);
    try {
      await this.users.changeOwnPassword(user.userId, user.sessionId, input.currentPassword, input.newPassword);
    } catch (error: unknown) {
      if (error instanceof VerificationFailedError) {
        this.throttle.recordFailure(user.username, request.ip);
      }
      throw error;
    }
    await this.audit.record({ actor: user, action: "auth.password.changed", target: user.userId, ...(request.ip === undefined ? {} : { ipAddress: request.ip }) });
  }

  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new Error("Guard let a guest through to an account route.");
    }
    return principal;
  }
}
