/**
 * Purpose: Root NestJS module for normal mode (after setup is complete).
 * Responsibilities: Wire the open database, secret vault, instance config, OIDC client factory, the global
 *                   permission guard, the error filter and every feature controller and service.
 * Public APIs: NormalModeModule.forRoot(options), NormalModeOptions
 * Dependencies: @nestjs/common, @nestjs/core, feature modules under src/
 * Notes: Built after the ORM is open, so app routes only exist once a valid configuration exists.
 *        oidcClients can be replaced (tests use a fake IdP); production uses openid-client.
 */
import { Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import type { DatabaseConnector } from "@diademwom/db";
import { AuditController } from "../audit/audit.controller.js";
import { AuditLog } from "../audit/audit-log.js";
import { AuthController } from "../auth/auth.controller.js";
import { IdentityAdminController } from "../auth/identity-admin.controller.js";
import { IdentitySettingsService } from "../auth/identity-settings.service.js";
import { LocalLoginService } from "../auth/local-login.service.js";
import { LoginChallengeService } from "../auth/login-challenge.service.js";
import { LoginThrottle } from "../auth/login-throttle.js";
import { MfaController } from "../auth/mfa.controller.js";
import { MfaService } from "../auth/mfa.service.js";
import { BackchannelLogoutService } from "../auth/oidc/backchannel-logout.service.js";
import { IdpAccountSync } from "../auth/oidc/idp-account-sync.js";
import { OIDC_CLIENT_FACTORY, type OidcClientFactory } from "../auth/oidc/oidc-client.js";
import { OidcLoginService } from "../auth/oidc/oidc-login.service.js";
import { OidcProviderService } from "../auth/oidc/oidc-provider.service.js";
import { OidcController } from "../auth/oidc/oidc.controller.js";
import { SessionRevalidator } from "../auth/oidc/session-revalidator.js";
import { PasswordHasher } from "../auth/password-hasher.js";
import { PasswordPolicyController } from "../auth/password-policy.controller.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { RecoveryService } from "../auth/recovery.service.js";
import { SessionService } from "../auth/session-service.js";
import { INSTANCE_CONFIG, SingleUserAccess } from "../auth/single-user-access.js";
import { UserAdminService } from "../auth/user-admin.service.js";
import { UsersController } from "../auth/users.controller.js";
import type { InstanceConfig } from "../config/config-schema.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { HEALTH_REPORTER, HealthController, type HealthReporter } from "../health/health.controller.js";
import { AppErrorFilter } from "../http/error-filter.js";
import { GroupAdminService } from "../permissions/group-admin.service.js";
import { GroupGraphService } from "../permissions/group-graph.service.js";
import { GroupsController } from "../permissions/groups.controller.js";
import { PermissionGuard } from "../permissions/permission-guard.js";
import { PermissionResolver } from "../permissions/permission-resolver.js";
import { SecretVault } from "../secrets/secret-vault.js";

export interface NormalModeOptions {
  readonly database: DatabaseHandle;
  readonly connector: DatabaseConnector;
  readonly vault: SecretVault;
  readonly config: InstanceConfig;
  readonly oidcClients: OidcClientFactory;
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
      controllers: [
        HealthController, AuthController, OidcController, MfaController, PasswordPolicyController,
        AuditController, GroupsController, UsersController, IdentityAdminController,
      ],
      providers: [
        { provide: DatabaseHandle, useValue: options.database },
        { provide: SecretVault, useValue: options.vault },
        { provide: INSTANCE_CONFIG, useValue: options.config },
        { provide: OIDC_CLIENT_FACTORY, useValue: options.oidcClients },
        { provide: HEALTH_REPORTER, useValue: reporter },
        { provide: APP_GUARD, useClass: PermissionGuard },
        { provide: APP_FILTER, useClass: AppErrorFilter },
        AuditLog, BackchannelLogoutService, GroupAdminService, GroupGraphService, IdentitySettingsService,
        IdpAccountSync, LocalLoginService, LoginChallengeService, LoginThrottle, MfaService, OidcLoginService,
        OidcProviderService, PasswordHasher, PermissionResolver, PrincipalResolver, RecoveryService,
        SessionRevalidator, SessionService, SingleUserAccess, UserAdminService,
      ],
    };
  }
}
