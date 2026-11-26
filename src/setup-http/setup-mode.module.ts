/**
 * Purpose: Root NestJS module for setup mode.
 * Responsibilities: Register the setup controller, health routes, the setup-token guard and the error filter.
 * Public APIs: SetupModeModule.forRoot(flow)
 * Dependencies: @nestjs/common, @nestjs/core, ../setup/setup-flow
 * Notes: Has no database-backed routes; normal-mode routes don't exist until setup completes.
 */
import { Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { HEALTH_REPORTER, HealthController, type HealthReporter } from "../health/health.controller.js";
import { AppErrorFilter } from "../http/error-filter.js";
import { SetupFlow } from "../setup/setup-flow.js";
import { SetupController } from "./setup.controller.js";
import { SetupTokenGuard } from "./setup-token.guard.js";

@Module({})
export class SetupModeModule {
  public static forRoot(flow: SetupFlow): DynamicModule {
    const reporter: HealthReporter = { mode: "setup", isHealthy: () => Promise.resolve(true) };
    return {
      module: SetupModeModule,
      controllers: [HealthController, SetupController],
      providers: [
        { provide: SetupFlow, useValue: flow },
        { provide: HEALTH_REPORTER, useValue: reporter },
        { provide: APP_GUARD, useClass: SetupTokenGuard },
        { provide: APP_FILTER, useClass: AppErrorFilter },
      ],
    };
  }
}
