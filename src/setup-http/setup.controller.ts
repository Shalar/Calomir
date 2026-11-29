/**
 * Purpose: HTTP routes for first-run setup.
 * Responsibilities: Expose status, database check/apply, two-factor start/verify, the wizard's finish, and
 *                   first-admin creation (for scripted setups) over JSON; validate input.
 * Public APIs: SetupController (all under /api/setup, all require the setup token)
 * Dependencies: @nestjs/common, zod, ../setup/setup-flow
 * Notes: These routes exist only in the setup-mode app; after setup completes that app is closed.
 */
import { Body, Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import { z } from "zod";
import { RequireSetupToken } from "../permissions/route-access.js";
import type { DatabaseCheckResult } from "../setup/database-setup.js";
import { SetupFlow, type MfaStart, type SetupFinishResult, type SetupStatus, type SetupStep } from "../setup/setup-flow.js";
import { passwordPolicySchema } from "../auth/password-policy.js";
import { parseInput } from "../validation/parse-input.js";
import { emailAddressSchema } from "../auth/email-address.js";

const databaseSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  acknowledgeForeignTables: z.boolean().default(false),
}).strict();

const adminSchema = z.object({
  username: z.string().trim().min(1).max(128).regex(/^[\p{L}\p{N}._@-]+$/u, "Use letters, digits and . _ @ - only."),
  displayName: z.string().trim().min(1).max(256).optional(),
  email: emailAddressSchema.optional(),
  password: z.string().max(1024).optional(),
}).strict();

const mfaStartSchema = z.object({ username: adminSchema.shape.username }).strict();
const mfaVerifySchema = z.object({ code: z.string().trim().min(1).max(32) }).strict();
const finishSchema = z.object({
  database: databaseSchema.optional(),
  policy: passwordPolicySchema,
  admin: adminSchema,
  mfa: z.boolean().default(false),
}).strict();

@Controller("api/setup")
@RequireSetupToken()
export class SetupController {
  public constructor(@Inject(SetupFlow) private readonly flow: SetupFlow) {}

  @Get("status")
  public async status(): Promise<SetupStatus> {
    return this.flow.status();
  }

  @Post("database/check")
  @HttpCode(200)
  public async check(@Body() body: unknown): Promise<DatabaseCheckResult> {
    return this.flow.checkDatabase(parseInput(databaseSchema, body).url);
  }

  @Post("database")
  @HttpCode(200)
  public async apply(@Body() body: unknown): Promise<{ step: SetupStep }> {
    const input = parseInput(databaseSchema, body);
    return { step: await this.flow.applyDatabase(input.url, input.acknowledgeForeignTables) };
  }

  @Post("mfa/start")
  @HttpCode(200)
  public startMfa(@Body() body: unknown): MfaStart {
    return this.flow.startMfa(parseInput(mfaStartSchema, body).username);
  }

  @Post("mfa/verify")
  @HttpCode(204)
  public async verifyMfa(@Body() body: unknown): Promise<void> {
    await this.flow.verifyMfa(parseInput(mfaVerifySchema, body).code);
  }

  /** The wizard's last step: everything entered, saved together. */
  @Post("finish")
  @HttpCode(200)
  public async finish(@Body() body: unknown): Promise<SetupFinishResult & { step: SetupStep }> {
    const input = parseInput(finishSchema, body);
    const result = await this.flow.finish({
      database: input.database,
      policy: input.policy,
      admin: {
        username: input.admin.username,
        displayName: input.admin.displayName ?? input.admin.username,
        email: input.admin.email,
        password: input.admin.password === undefined || input.admin.password === "" ? undefined : input.admin.password,
      },
      mfa: input.mfa,
    });
    return { ...result, step: "complete" };
  }

  @Post("admin")
  @HttpCode(200)
  public async createAdmin(@Body() body: unknown): Promise<{ step: SetupStep }> {
    const input = parseInput(adminSchema, body);
    await this.flow.createAdmin({
      username: input.username,
      displayName: input.displayName ?? input.username,
      email: input.email,
      password: input.password === undefined || input.password === "" ? undefined : input.password,
    });
    return { step: "complete" };
  }
}
