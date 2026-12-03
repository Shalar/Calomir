/**
 * Purpose: Admin routes for Settings → System → Updates and the update notice.
 * Responsibilities: GET /api/admin/updates (current version, channel, last check, the available update and this
 *                   admin's dismissal); PUT /api/admin/updates (choose the channel, audited); POST
 *                   /api/admin/updates/check (check now, via the job); POST /api/admin/updates/dismiss (hide the
 *                   notice about one version for this admin).
 * Public APIs: UpdatesController
 * Dependencies: @nestjs/common, express, zod, ../audit, ../auth/principal-resolver, ../permissions, ../jobs,
 *               ./update-check.service, ./release-version
 * Notes: Needs settings.manage. Changing the channel clears nothing: the next check (started at once) replaces the
 *        stored result. Identity comes from the session.
 */
import { Body, Controller, Get, HttpCode, Inject, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { UnauthenticatedError } from "../errors/app-errors.js";
import { JobScheduler } from "../jobs/job-scheduler.service.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import type { Principal } from "../permissions/principal.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { RELEASE_CHANNELS } from "./release-version.js";
import { UpdateCheckService, type UpdatesView } from "./update-check.service.js";

const channelSchema = z.object({ channel: z.enum(RELEASE_CHANNELS) }).strict();
const dismissSchema = z.object({ version: z.string().min(1).max(64) }).strict();

@Controller("api/admin/updates")
@RequirePermission(Permissions.settingsManage)
export class UpdatesController {
  public constructor(
    @Inject(UpdateCheckService) private readonly updates: UpdateCheckService,
    @Inject(JobScheduler) private readonly scheduler: JobScheduler,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
  ) {}

  @Get()
  public async view(@CurrentRequest() request: Request): Promise<UpdatesView> {
    return this.updates.view((await this.user(request)).userId);
  }

  @Put()
  public async setChannel(@Body() body: unknown, @CurrentRequest() request: Request): Promise<UpdatesView> {
    const input = parseInput(channelSchema, body);
    const user = await this.user(request);
    await this.updates.setChannel(input.channel);
    await this.audit.record({ actor: user, action: "updates.channel", details: { channel: input.channel } });
    return this.updates.view(user.userId);
  }

  @Post("check")
  @HttpCode(202)
  public async check(@CurrentRequest() request: Request): Promise<{ started: true }> {
    await this.scheduler.start("updates.check", await this.user(request));
    return { started: true };
  }

  @Post("dismiss")
  @HttpCode(204)
  public async dismiss(@Body() body: unknown, @CurrentRequest() request: Request): Promise<void> {
    const input = parseInput(dismissSchema, body);
    await this.updates.dismiss((await this.user(request)).userId, input.version);
  }

  private async user(request: Request): Promise<Extract<Principal, { kind: "user" }>> {
    const principal = await this.principals.resolve(request);
    if (principal.kind !== "user") {
      throw new UnauthenticatedError("Sign in first.");
    }
    return principal;
  }
}
