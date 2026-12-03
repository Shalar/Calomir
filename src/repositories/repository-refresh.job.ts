/**
 * Purpose: The "refresh package repositories" job: fetch every repository's signed index again.
 * Responsibilities: Refresh each repository, so new versions show and an expiring index is replaced in time; count
 *                   what was refreshed and what failed.
 * Public APIs: RepositoryRefreshJob
 * Dependencies: @nestjs/common, ../jobs/job-definition, ./repository.service
 * Notes: A failed refresh keeps the last good index and records the failure on the repository; it never installs
 *        anything.
 */
import { Inject, Injectable } from "@nestjs/common";
import type { JobDefinition, JobResult } from "../jobs/job-definition.js";
import { RepositoryService } from "./repository.service.js";

@Injectable()
export class RepositoryRefreshJob implements JobDefinition {
  public readonly key = "repositories.refresh";
  public readonly defaultIntervalHours = 24;

  public constructor(@Inject(RepositoryService) private readonly repositories: RepositoryService) {}

  public async run(): Promise<JobResult> {
    return this.repositories.refreshAll();
  }
}
