/**
 * Purpose: Root NestJS module for normal mode (after setup is complete).
 * Responsibilities: Wire the open database, the global permission guard, the error filter and every
 *                   feature controller.
 * Public APIs: NormalModeModule.forRoot(options)
 * Dependencies: @nestjs/common, @nestjs/core, feature modules under src/
 * Notes: Built after the ORM is open, so app routes only exist once a valid configuration exists.
 */
import { Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import type { DatabaseConnector } from "@diademwom/db";
import { AuditController } from "../audit/audit.controller.js";
import { AuditLog } from "../audit/audit-log.js";
import { AuthController } from "../auth/auth.controller.js";
import { LocalLoginService } from "../auth/local-login.service.js";
import { LoginThrottle } from "../auth/login-throttle.js";
import { PasswordHasher } from "../auth/password-hasher.js";
import { PasswordPolicyController } from "../auth/password-policy.controller.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { SessionService } from "../auth/session-service.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { HEALTH_REPORTER, HealthController, type HealthReporter } from "../health/health.controller.js";
import { AppErrorFilter } from "../http/error-filter.js";
import { PermissionGuard } from "../permissions/permission-guard.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";

export interface NormalModeOptions {
  readonly database: DatabaseHandle;
  readonly connector: DatabaseConnector;
}

@Module({})
export class NormalModeModule {
  public static forRoot(options: NormalModeOptions): DynamicModule {
    const reporter: HealthReporter = {
      mode: "normal",
      isHealthy: async () => (await options.connector.checkHealth(options.database.orm)).healthy,
    };
    return {
      module: NormalModeModule,
      controllers: [HealthController, AuthController, PasswordPolicyController, AuditController],
      providers: [
        { provide: DatabaseHandle, useValue: options.database },
        { provide: HEALTH_REPORTER, useValue: reporter },
        { provide: APP_GUARD, useClass: PermissionGuard },
        { provide: APP_FILTER, useClass: AppErrorFilter },
        AuditLog,
        LocalLoginService,
        LoginThrottle,
        PasswordHasher,
        PermissionResolver,
        PrincipalResolver,
        SessionService,
      ],
    };
  }
}
