/**
 * Purpose: Root NestJS module for normal mode (after setup is complete).
 * Responsibilities: Wire the open database, secret vault, instance config, OIDC client factory, the global
 *                   permission guard, the error filter and every feature controller and service.
 * Public APIs: NormalModeModule.forRoot(options), NormalModeOptions
 * Dependencies: @nestjs/common, @nestjs/core, feature modules under src/
 * Notes: Built after the ORM is open, so app routes only exist once a valid configuration exists.
 *        oidcClients and frameProbe can be replaced (tests use fakes); production uses real network calls.
 */
import { Module, type DynamicModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import type { DatabaseConnector } from "@diademwom/db";
import { AuditController } from "../audit/audit.controller.js";
import { AuditLog } from "../audit/audit-log.js";
import { AccountController } from "../auth/account.controller.js";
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
import { AutoSignInController, AutoSignInFlow } from "../auth/oidc/auto-sign-in.js";
import { SignInOrderController } from "../auth/oidc/sign-in-order.controller.js";
import { SignInOrderService } from "../auth/oidc/sign-in-order.service.js";
import { SessionRevalidator } from "../auth/oidc/session-revalidator.js";
import { PasswordHasher } from "../auth/password-hasher.js";
import { ProfileController } from "../auth/profile.controller.js";
import { PasswordPolicyController } from "../auth/password-policy.controller.js";
import { PrincipalResolver } from "../auth/principal-resolver.js";
import { RecoveryService } from "../auth/recovery.service.js";
import { RequiredActionsService } from "../auth/required-actions.js";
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
import { ChangeFeed } from "../events/change-feed.js";
import { EventHub, LIVE_TOPICS, type LiveTopic } from "../events/event-hub.js";
import type { IconFetcher } from "@diademwom/icon-resolver/server";
import { CustomIconsController } from "../icons/custom-icons.controller.js";
import { CustomIconsService } from "../icons/custom-icons.service.js";
import { ICON_FETCHER, IconCache } from "../icons/icon-cache.js";
import { IconRefreshJob } from "../jobs/icon-refresh.job.js";
import { JOBS, type JobDefinition } from "../jobs/job-definition.js";
import { JOB_TICK_MS, JobScheduler } from "../jobs/job-scheduler.service.js";
import { EmailAccountService } from "../email/email-account.service.js";
import { EmailSettingsStore } from "../email/email-settings.js";
import { EmailTokenService } from "../email/email-tokens.js";
import { EMAIL_TRANSPORT, SmtpMailTransport, type MailTransport } from "../email/email-transport.js";
import { EmailController } from "../email/email.controller.js";
import { EmailService } from "../email/email.service.js";
import { JobsController } from "../jobs/jobs.controller.js";
import { OidcEmailLinkService } from "../auth/oidc/oidc-email-link.service.js";
import { OidcLinkController } from "../auth/oidc/oidc-link.controller.js";
import { PreviewController } from "../permissions/preview.controller.js";
import { UpdateCheckJob } from "../updates/update-check.job.js";
import { RELEASES_FETCH, UpdateCheckService } from "../updates/update-check.service.js";
import { RepositoriesController } from "../repositories/repositories.controller.js";
import { REPOSITORY_FETCH } from "../repositories/repository-fetch.js";
import { RepositoryRefreshJob } from "../repositories/repository-refresh.job.js";
import { RepositoryService } from "../repositories/repository.service.js";
import { UpdatesController } from "../updates/updates.controller.js";
import { IconsController } from "../icons/icons.controller.js";
import { FRAME_PROBE, HttpFrameProbe, type FrameProbe } from "../menu/frame-probe.js";
import { MenuAdminController } from "../menu/menu-admin.controller.js";
import { MenuAdminService } from "../menu/menu-admin.service.js";
import { MenuStore } from "../menu/menu-store.js";
import { MenuStatusService } from "../menu/menu-status.js";
import { WidgetStorageService } from "../widgets/host/widget-storage.service.js";
import { PersonalSourcesService } from "../widgets/host/personal-sources.service.js";
import { UserSignInsService } from "../widgets/host/user-sign-ins.service.js";
import { PLEX_TV_URL, SignInFlows } from "../widgets/host/sign-in-flows.js";
import { SignInsService } from "../widgets/host/sign-ins.service.js";
import { SharedStorageService } from "../widgets/host/shared-storage.service.js";
import { EmailLinksService } from "../widgets/host/email-links.service.js";
import { OAuthClientsService } from "../widgets/host/oauth-clients.service.js";
import { OAuthTokensService } from "../widgets/host/oauth-tokens.service.js";
import { OAuthClientsController, OAuthController } from "../widgets/host/oauth.controller.js";
import { PersonalSourcesController } from "../widgets/host/personal-sources.controller.js";
import { MenuController, MenuTopic } from "../menu/menu.controller.js";
import { SecretVault } from "../secrets/secret-vault.js";
import { EXPERIMENTS, NO_EXPERIMENTS, type Experiments } from "../config/experiments.js";
import { DEFAULT_MEDIA_LIMITS, MEDIA_LIMITS, type MediaLimits } from "../config/media-limits.js";
import { SESSION_LIFETIME, type SessionLifetime } from "../config/session-lifetime.js";
import { AppearanceAdminController } from "../themes/appearance-admin.controller.js";
import { AppearanceController } from "../themes/appearance.controller.js";
import { AppearanceService } from "../themes/appearance.service.js";
import { ThemeImagesController, ThemeImageStore } from "../themes/theme-images.js";
import { PreferenceService } from "../preferences/preference.service.js";
import { ThemeCatalog } from "../themes/theme-catalog.js";
import { SecretsController } from "../secrets/secrets.controller.js";
import { SecretTestTokens } from "../secrets/secret-test-tokens.js";
import { SecretStoreService } from "../secrets/secret-store.service.js";
import { LinkedAccountStore } from "../widgets/host/linked-account-store.js";
import { LinkedAccountsController, WidgetLinkedAccountsController } from "../widgets/host/linked-accounts.controller.js";
import { OutboundCallService } from "../widgets/host/outbound-call.service.js";
import { LiveStreamsService } from "../widgets/host/live-streams.service.js";
import { ResponseCache } from "../widgets/host/response-cache.js";
import { ScopeRuleStore } from "../widgets/host/scope-rule-store.js";
import { ServiceHttp } from "../widgets/host/service-http.js";
import { ServiceSessions } from "../widgets/host/service-sessions.js";
import { WidgetAdminService } from "../widgets/host/widget-admin.service.js";
import { WidgetPackagesController } from "../widgets/host/widget-packages.controller.js";
import { WidgetPackagesService } from "../widgets/host/widget-packages.service.js";
import { WidgetStore } from "../widgets/host/widget-store.js";
import { WidgetUiController } from "../widgets/host/widget-ui.controller.js";
import { WidgetMediaController } from "../widgets/host/widget-media.controller.js";
import { MediaStreamsService } from "../widgets/host/media-streams.service.js";
import { MediaSessionsService } from "../widgets/host/media-sessions.service.js";
import { WidgetsAdminController } from "../widgets/host/widgets-admin.controller.js";
import { SecretTestController } from "../widgets/host/secret-test.controller.js";
import { ServiceTester } from "../widgets/host/service-tester.js";
import { WidgetsController, WidgetsTopic } from "../widgets/host/widgets.controller.js";
import { WidgetsService } from "../widgets/host/widgets.service.js";

export interface NormalModeOptions {
  readonly database: DatabaseHandle;
  readonly connector: DatabaseConnector;
  readonly vault: SecretVault;
  readonly config: InstanceConfig;
  readonly oidcClients: OidcClientFactory;
  /** Checks whether menu item sites allow framing; tests pass a fake. Defaults to real HTTP requests. */
  readonly frameProbe?: FrameProbe;
  /** Grabs and stores remote menu icons (file cache under DATA_DIR in production). */
  readonly iconFetcher: IconFetcher;
  /** Session lengths, from the environment or the defaults. */
  readonly sessionLifetime: SessionLifetime;
  /** Experimental features switched on in the environment. Default: none. */
  readonly experiments?: Experiments;
  /** Limits on widgets' cameras and videos, from the environment or the defaults. */
  readonly mediaLimits?: MediaLimits;
  /** The theme catalog shared with the page renderer; installed themes are loaded into it at startup. */
  readonly themes: ThemeCatalog;
  /** How often the job scheduler looks for due jobs; tests shorten it. Default one minute. */
  readonly jobTickMs?: number;
  /** Replaces fetch for the update checker's request to GitHub (tests). */
  readonly releasesFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Replaces fetch for package repository requests (tests). */
  readonly repositoryFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Where plex.tv is, for Plex sign-ins (tests point it at a fake). */
  readonly plexTvUrl?: string;
  /** Replaces the SMTP transport (tests capture messages instead). */
  readonly mailTransport?: MailTransport;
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
        HealthController, AuthController, AccountController, OidcController, AutoSignInController, SignInOrderController, MfaController, PasswordPolicyController,
        AuditController, GroupsController, UsersController, IdentityAdminController, MenuController,
        MenuAdminController, IconsController, AppearanceController, AppearanceAdminController, ThemeImagesController, ProfileController,
        WidgetsController, WidgetUiController, WidgetMediaController, WidgetsAdminController, WidgetPackagesController, SecretsController, SecretTestController, LinkedAccountsController, WidgetLinkedAccountsController, OAuthController, OAuthClientsController, PersonalSourcesController,
        JobsController, UpdatesController, PreviewController, EmailController, OidcLinkController, CustomIconsController, RepositoriesController,
      ],
      providers: [
        { provide: DatabaseHandle, useValue: options.database },
        { provide: SecretVault, useValue: options.vault },
        { provide: INSTANCE_CONFIG, useValue: options.config },
        { provide: OIDC_CLIENT_FACTORY, useValue: options.oidcClients },
        { provide: HEALTH_REPORTER, useValue: reporter },
        { provide: FRAME_PROBE, useValue: options.frameProbe ?? new HttpFrameProbe() },
        { provide: ICON_FETCHER, useValue: options.iconFetcher },
        { provide: SESSION_LIFETIME, useValue: options.sessionLifetime },
        { provide: EXPERIMENTS, useValue: options.experiments ?? NO_EXPERIMENTS },
        { provide: MEDIA_LIMITS, useValue: options.mediaLimits ?? DEFAULT_MEDIA_LIMITS },
        { provide: ThemeCatalog, useValue: options.themes },
        { provide: ServiceHttp, useValue: new ServiceHttp() },
        { provide: ResponseCache, useValue: new ResponseCache() },
        ServiceSessions,
        MenuStatusService,
        WidgetStorageService,
        PersonalSourcesService, UserSignInsService, SignInFlows, SignInsService, SharedStorageService, EmailLinksService, OAuthClientsService, OAuthTokensService,
        ...(options.plexTvUrl === undefined ? [] : [{ provide: PLEX_TV_URL, useValue: options.plexTvUrl }]),
        { provide: LIVE_TOPICS, useFactory: (menu: MenuTopic, widgets: WidgetsTopic): LiveTopic[] => [menu, widgets], inject: [MenuTopic, WidgetsTopic] },
        {
          provide: JOBS, useFactory: (icons: IconRefreshJob, updates: UpdateCheckJob, repositories: RepositoryRefreshJob): JobDefinition[] => [icons, updates, repositories],
          inject: [IconRefreshJob, UpdateCheckJob, RepositoryRefreshJob],
        },
        { provide: RELEASES_FETCH, useValue: options.releasesFetch },
        { provide: REPOSITORY_FETCH, useValue: options.repositoryFetch },
        { provide: JOB_TICK_MS, useValue: options.jobTickMs },
        { provide: EMAIL_TRANSPORT, useValue: options.mailTransport ?? new SmtpMailTransport() },
        { provide: APP_GUARD, useClass: PermissionGuard },
        { provide: APP_FILTER, useClass: AppErrorFilter },
        AppearanceService, AuditLog, PreferenceService, IconRefreshJob, JobScheduler, UpdateCheckJob, UpdateCheckService, EmailSettingsStore, EmailService, EmailTokenService, EmailAccountService, OidcEmailLinkService, CustomIconsService, ThemeImageStore, RepositoryService, RepositoryRefreshJob,
        LinkedAccountStore, LiveStreamsService, MediaSessionsService, MediaStreamsService, OutboundCallService, ScopeRuleStore, SecretStoreService, SecretTestTokens, ServiceTester, WidgetAdminService, WidgetPackagesService, WidgetStore,
        WidgetsService, WidgetsTopic, BackchannelLogoutService, ChangeFeed, IconCache, EventHub, MenuAdminService, MenuStore, MenuTopic, GroupAdminService, GroupGraphService, IdentitySettingsService,
        IdpAccountSync, LocalLoginService, LoginChallengeService, LoginThrottle, MfaService, OidcLoginService, AutoSignInFlow, SignInOrderService,
        OidcProviderService, PasswordHasher, PermissionResolver, PrincipalResolver, RecoveryService, RequiredActionsService,
        SessionRevalidator, SessionService, SingleUserAccess, UserAdminService,
      ],
    };
  }
}
