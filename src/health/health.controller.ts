/**
 * Purpose: Liveness and mode endpoints shared by setup and normal mode.
 * Responsibilities: GET /health for the container health check, GET /api/mode for the frontend.
 * Public APIs: HealthController, HEALTH_REPORTER
 * Dependencies: @nestjs/common
 * Notes: Public by design; reports no configuration details.
 */
import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import { AllowWhileActionsPending, Public } from "../permissions/route-access.js";

export type AppMode = "setup" | "normal";

export interface HealthReporter {
  readonly mode: AppMode;
  /** Resolves true when the app can serve requests, e.g. the database answers. */
  isHealthy(): Promise<boolean>;
}

export const HEALTH_REPORTER = Symbol("HEALTH_REPORTER");

@Controller()
@AllowWhileActionsPending()
export class HealthController {
  public constructor(@Inject(HEALTH_REPORTER) private readonly reporter: HealthReporter) {}

  @Public()
  @Get("health")
  public async health(): Promise<{ status: "ok"; mode: AppMode }> {
    if (!(await this.reporter.isHealthy())) {
      throw new ServiceUnavailableException();
    }
    return { status: "ok", mode: this.reporter.mode };
  }

  @Public()
  @Get("api/mode")
  public mode(): { mode: AppMode } {
    return { mode: this.reporter.mode };
  }
}
