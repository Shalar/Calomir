/**
 * Purpose: HTTP routes for first-run setup.
 * Responsibilities: Expose status, database check/apply and first-admin creation over JSON; validate input.
 * Public APIs: SetupController (all under /api/setup, all require the setup token)
 * Dependencies: @nestjs/common, zod, ../setup/setup-flow
 * Notes: These routes exist only in the setup-mode app; after setup completes that app is closed.
 */
import { Body, Controller, Get, HttpCode, Inject, Post } from "@nestjs/common";
import { z } from "zod";
import { RequireSetupToken } from "../permissions/route-access.js";
import type { DatabaseCheckResult } from "../setup/database-setup.js";
import { SetupFlow, type SetupStatus, type SetupStep } from "../setup/setup-flow.js";
import { parseInput } from "../validation/parse-input.js";

const databaseSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  acknowledgeForeignTables: z.boolean().default(false),
}).strict();

const adminSchema = z.object({
  username: z.string().trim().min(1).max(128).regex(/^[\p{L}\p{N}._@-]+$/u, "Use letters, digits and . _ @ - only."),
  displayName: z.string().trim().min(1).max(256).optional(),
  email: z.email().max(320).optional(),
  password: z.string().max(1024).optional(),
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
