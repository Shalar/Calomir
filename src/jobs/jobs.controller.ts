/**
 * Purpose: Admin routes for the background jobs (Settings → System → Jobs).
 * Responsibilities: GET /api/admin/jobs lists them; PUT /api/admin/jobs/:key turns one on or off and sets how often
 *                   it runs; POST /api/admin/jobs/:key/run starts a run now (202; the page follows its progress).
 *                   Changes and requested runs are audited; each run is audited by the scheduler.
 * Public APIs: JobsController
 * Dependencies: @nestjs/common, express, zod, ../audit, ../auth/principal-resolver, ../permissions, ./job-scheduler.service
 * Notes: Needs settings.manage. Jobs are built in, so there is no create or delete.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AuditLog } from "../audit/audit-log.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { CurrentRequest } from "../permissions/current-request.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { RequirePermission } from "../permissions/route-access.js";
import { parseInput } from "../validation/parse-input.js";
import { JOB_INTERVALS } from "./job-definition.js";
import { JobScheduler, type JobView } from "./job-scheduler.service.js";

const keySchema = z.string().min(1).max(64).regex(/^[a-z0-9.-]+$/);
const updateSchema = z.object({
  enabled: z.boolean().optional(),
  intervalHours: z.union(JOB_INTERVALS.map((hours) => z.literal(hours))).optional(),
}).strict();

@Controller("api/admin/jobs")
@RequirePermission(Permissions.settingsManage)
export class JobsController {
  public constructor(
    @Inject(JobScheduler) private readonly scheduler: JobScheduler,
    @Inject(AuditLog) private readonly audit: AuditLog,
    @Inject(PrincipalResolver) private readonly principals: PrincipalResolver,
  ) {}

  @Get()
  public async list(): Promise<JobView[]> {
    return this.scheduler.list();
  }

  @Put(":key")
  public async update(@Param("key") key: string, @Body() body: unknown, @CurrentRequest() request: Request): Promise<JobView> {
    const input = parseInput(updateSchema, body);
    const updated = await this.scheduler.update(parseInput(keySchema, key), input);
    await this.audit.record({ actor: await this.principals.resolve(request), action: "job.update", target: updated.key, details: { ...input } });
    return updated;
  }

  @Post(":key/run")
  @HttpCode(202)
  public async run(@Param("key") key: string, @CurrentRequest() request: Request): Promise<{ started: true }> {
    const actor = await this.principals.resolve(request);
    await this.scheduler.start(parseInput(keySchema, key), actor);
    return { started: true };
  }
}
