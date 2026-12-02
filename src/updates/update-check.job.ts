/**
 * Purpose: The "check for updates" job: asks GitHub daily whether a newer Calomir is out on the chosen channel.
 * Responsibilities: Run UpdateCheckService.check() and report { available: 0 | 1 }.
 * Public APIs: UpdateCheckJob
 * Dependencies: @nestjs/common, ./update-check.service, ../jobs/job-definition
 * Notes: Switching this job off (Settings → System → Jobs or Updates) stops every request to GitHub.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { JobDefinition, JobResult } from "../jobs/job-definition.js";
import { UpdateCheckService } from "./update-check.service.js";

@Injectable()
export class UpdateCheckJob implements JobDefinition {
  public readonly key = "updates.check";
  public readonly defaultIntervalHours = 24;

  public constructor(@Inject(UpdateCheckService) private readonly updates: UpdateCheckService) {}

  public async run(): Promise<JobResult> {
    return { available: (await this.updates.check()) ? 1 : 0 };
  }
}
