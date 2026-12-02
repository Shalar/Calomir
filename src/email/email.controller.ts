/**
 * Purpose: HTTP routes for email: the admin settings, the signed-in user's own address, and the links in emails.
 * Responsibilities:
 *   - Settings → System → Email (settings.manage): GET/PUT /api/admin/email, POST /api/admin/email/test (to the
 *     admin's own address). The SMTP password is write-only.
 *   - Signed in: POST /api/me/email/verify (send a confirmation link), PUT /api/me/email (change it: current password,
 *     then a link to the new address).
 *   - Public: POST /api/auth/email/confirm, POST /api/auth/password/forgot, POST /api/auth/password/reset.
 *   Every change is audited, without tokens, passwords or addresses beyond what's needed.
 * Public APIs: EmailController
 * Dependencies: @nestjs/common, express, zod, ../audit, ../auth, ../permissions, ./email-settings, ./email.service,
 *               ./email-account.service
 * Notes: "Forgot" always answers 202, whether or not the account exists. Identity comes from the session only.
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { emailAddressSchema } from "../auth/email-address.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";
import { ConflictError, UnauthenticatedError } from "../errors/app-errors.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import type { UserPrincipal } from "../permissions/principal.js";
import { Public, RequirePermission, RequireSignIn } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { EmailAccountService } from "./email-account.service.js";
import { emailSettingsSchema, EmailSettingsStore, type EmailSettingsView } from "./email-settings.js";
import { EmailService } from "./email.service.js";

const tokenSchema = z.object({ token: z.string().min(16).max(128) }).strict();
const forgotSchema = z.object({ login: z.string().trim().min(1).max(320) }).strict();
const resetSchema = z.object({ token: z.string().min(16).max(128), password: z.string().min(1).max(1024) }).strict();
const changeSchema = z.object({ email: emailAddressSchema, currentPassword: z.string().min(1).max(1024) }).strict();

@Controller("api")
export class EmailController {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(EmailSettingsStore) private readonly settings: EmailSettingsStore,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(EmailAccountService) private readonly accounts: EmailAccountService,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
    @Inject(AuditLog) private readonly audit: AuditLog,
  ) {}

  @Get("admin/email")
  @RequirePermission(Permissions.settingsManage)
  public async view(): Promise<EmailSettingsView> {
    return this.settings.view();
  }

  @Put("admin/email")
  @RequirePermission(Permissions.settingsManage)
  public async save(@Body() body: unknown, @CurrentRequest() request: Request): Promise<EmailSettingsView> {
    const input = parseInput(emailSettingsSchema, body);
    await this.settings.save(input);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "email.settings", details: {
      enabled: input.enabled, host: input.host, port: input.port, security: input.security, passwordChanged: input.password !== undefined,
    } });
    return this.settings.view();
  }

  @Post("admin/email/test")
  @HttpCode(204)
  @RequirePermission(Permissions.settingsManage)
  public async test(@CurrentRequest() request: Request): Promise<void> {
    const user = await this.userRecord(await this.user(request));
    if (user.email == null) {
      throw new ConflictError("Add an email address to your account first: the test goes to it.");
    }
    await this.email.send("test", { id: user.id, displayName: user.displayName, email: user.email });
    await this.audit.record({ actor: await this.principals.resolve(request), action: "email.test" });
  }

  @Post("me/email/verify")
  @HttpCode(204)
  @RequireSignIn()
  public async sendVerification(@CurrentRequest() request: Request): Promise<void> {
    await this.accounts.sendVerification((await this.user(request)).userId);
  }

  @Put("me/email")
  @HttpCode(204)
  @RequireSignIn()
  public async change(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(changeSchema, body);
    const actor = await this.user(request);
    await this.accounts.requestChange(actor.userId, input.currentPassword, input.email);
    await this.audit.record({ actor, action: "user.email.changeRequested", target: actor.userId });
  }

  @Post("auth/email/confirm")
  @HttpCode(204)
  @Public()
  public async confirm(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const userId = await this.accounts.confirm(parseInput(tokenSchema, body).token);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "user.email.confirmed", target: userId, ...EmailController.ip(request) });
  }

  @Post("auth/password/forgot")
  @HttpCode(202)
  @Public()
  public async forgot(@Body() body: unknown, @CurrentRequest() request: Request): Promise<{ sent: true }> {
    await this.accounts.forgot(parseInput(forgotSchema, body).login, request.ip);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "auth.password.resetRequested", ...EmailController.ip(request) });
    return { sent: true };
  }

  @Post("auth/password/reset")
  @HttpCode(204)
  @Public()
  public async reset(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(resetSchema, body);
    const userId = await this.accounts.reset(input.token, input.password);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "auth.password.reset", target: userId, ...EmailController.ip(request) });
  }

  private async user(request: Request): Promise<UserPrincipal> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new UnauthenticatedError("Sign in to continue.");
    }
    return principal;
  }

  private async userRecord(principal: UserPrincipal): Promise<User> {
    return this.database.fork().findOneOrFail(User, { id: principal.userId });
  }

  private static ip(request: Request): { ipAddress?: string } {
    return request.ip === undefined ? {} : { ipAddress: request.ip };
  }
}
