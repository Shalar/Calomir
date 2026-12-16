/**
 * Purpose: Starts the server in the right mode and switches from setup to normal mode in-process.
 * Responsibilities: Ensure the instance key pair and secret vault (and that the key is the one the database expects:
 *                   VaultCheck), load themes, load config, open and migrate the saved database (if any), decide setup vs normal
 *                   mode from the database's setup record, print the setup token, and build each mode's app.
 * Public APIs: Boot, RunningServer
 * Dependencies: @diademwom/db, ../config/*, ../db/*, ../setup/*, ../setup-http/*, ../app/*, ./app-host
 * Notes: Setup completion is read from the database, so a restart after setup goes straight to normal
 *        mode and a lost config file can't reopen setup on a configured database.
 */
import { existsSync } from "node:fs";
import type { MailTransport } from "../email/email-transport.js";
import { join } from "node:path";
import { DatabaseConnector } from "@diademwom/db";
import { Logger, type LoggerService, type LogLevel } from "@nestjs/common";
import { NormalModeModule } from "../app/normal-mode.module.js";
import { PasswordHasher } from "../auth/password-hasher.js";
import { ConfigStore } from "../config/config-store.js";
import { DataPaths } from "../config/data-paths.js";
import type { RuntimeSettings } from "../config/runtime-settings.js";
import type { DatabaseHandle } from "../db/database-handle.js";
import { DatabaseOpener } from "../db/database-opener.js";
import { DatabaseSetup } from "../setup/database-setup.js";
import { FirstAdminCreator } from "../setup/first-admin.js";
import { SetupFlow } from "../setup/setup-flow.js";
import { SetupToken } from "../setup/setup-token.js";
import { SetupModeModule } from "../setup-http/setup-mode.module.js";
import { BuiltinGroups } from "../system/builtin-groups.js";
import { InstanceKeys } from "../system/instance-keys.js";
import type { OidcClientFactory } from "../auth/oidc/oidc-client.js";
import { OpenIdClientFactory } from "../auth/oidc/openid-client-adapter.js";
import type { FrameProbe } from "../menu/frame-probe.js";
import { FileSystemIconStore, IconFetcher } from "@diademwom/icon-resolver/server";
import type { InstanceConfig } from "../config/config-schema.js";
import { SecretVault } from "../secrets/secret-vault.js";
import { VaultCheck } from "../secrets/vault-check.js";
import { AppHost } from "./app-host.js";
import { NestAppFactory } from "./nest-app-factory.js";
import { PageRenderer } from "../http/page-renderer.js";
import { ThemeCatalog } from "../themes/theme-catalog.js";
import { AppearanceService } from "../themes/appearance.service.js";

export interface RunningServer {
  readonly host: AppHost;
  /** Present while in setup mode; tests read the token from here instead of the logs. */
  readonly setupToken: SetupToken | undefined;
  mode(): "setup" | "normal";
  close(): Promise<void>;
}

export interface BootOptions {
  readonly settings: RuntimeSettings;
  readonly nestLogger?: LoggerService | LogLevel[] | false;
  /** Overrides the generated setup token (tests only). */
  readonly setupToken?: SetupToken;
  /** Replaces the OIDC client factory (tests use a fake IdP). Defaults to openid-client. */
  readonly oidcClients?: OidcClientFactory;
  /** Replaces the menu framing check (tests). */
  readonly frameProbe?: FrameProbe;
  /** Replaces the icon grab-and-cache fetcher (tests). Defaults to a file cache under DATA_DIR. */
  readonly iconFetcher?: IconFetcher;
  /** How often the job scheduler looks for due jobs (tests). Defaults to one minute. */
  readonly jobTickMs?: number;
  /** Replaces fetch for the update checker's request to GitHub (tests). */
  readonly releasesFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Replaces fetch for package repository requests (tests). */
  readonly repositoryFetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Where plex.tv is, for Plex sign-ins (tests only). */
  readonly plexTvUrl?: string;
  /** Replaces the SMTP transport (tests). */
  readonly mailTransport?: MailTransport;
}

export class Boot {
  private readonly logger = new Logger("Boot");
  private readonly connector = new DatabaseConnector();
  private readonly groups = new BuiltinGroups();
  private currentMode: "setup" | "normal" = "setup";
  private setupFlow: SetupFlow | undefined;

  public constructor(private readonly options: BootOptions) {}

  public async start(): Promise<RunningServer> {
    const { settings } = this.options;
    const paths = new DataPaths(settings.dataDir);
    paths.ensureExists();
    InstanceKeys.ensure(paths);
    // A missing key is created here; the database (once open) says whether that's right (VaultCheck).
    const keyWasMissing = !existsSync(paths.masterKeyFile);
    const vault = SecretVault.openOrCreate(paths);
    const vaultCheck = (database: DatabaseHandle): Promise<void> => new VaultCheck().verify(database, vault, paths.masterKeyFile, keyWasMissing);
    const configStore = new ConfigStore(paths, settings.databaseUrl);
    const config = configStore.load();
    const opener = new DatabaseOpener(this.connector, settings.migrationsDir);
    const factory = new NestAppFactory(config.trustedProxies, this.options.nestLogger ?? ["log", "warn", "error"]);
    const themes = await ThemeCatalog.create();
    const pages = new PageRenderer(join(settings.webRoot, "index.html"), themes);
    const host = new AppHost(config.trustedProxies, settings.webRoot, pages);
    const firstAdmin = new FirstAdminCreator(new PasswordHasher(), vault);

    const url = configStore.resolveDatabaseUrl(config);
    let existing: DatabaseHandle | undefined;
    if (url !== undefined) {
      existing = await opener.openAndMigrate(url, { attempts: 30, delayMs: 2_000 });
      await vaultCheck(existing);
      await this.groups.ensure(existing.fork());
      if (await firstAdmin.isSetupComplete(existing)) {
        await this.enterNormalMode(host, factory, existing, vault, config, themes);
        return this.running(host, undefined);
      }
    }

    const token = this.options.setupToken ?? SetupToken.generate();
    this.setupFlow = new SetupFlow({
      token,
      databaseSetup: new DatabaseSetup(this.connector, opener, configStore, settings.databaseUrl, vault),
      firstAdmin,
      defaultDatabaseUrl: `sqlite:${paths.defaultSqliteFile}`,
      usesEnvironmentUrl: configStore.hasEnvironmentOverride,
      allowPasswordlessAdmin: config.singleUser?.enabled === true,
      existingDatabase: existing,
      onComplete: async (database): Promise<void> => {
        await vaultCheck(database);
        await this.groups.ensure(database.fork());
        await this.enterNormalMode(host, factory, database, vault, configStore.load(), themes);
        this.logger.log("Setup complete. The setup token no longer works; switched to normal mode.");
      },
    });
    host.swap(await factory.create(SetupModeModule.forRoot(this.setupFlow)));
    this.announceSetupToken(token);
    return this.running(host, token);
  }

  private async enterNormalMode(
    host: AppHost,
    factory: NestAppFactory,
    database: DatabaseHandle,
    vault: SecretVault,
    config: InstanceConfig,
    themes: ThemeCatalog,
  ): Promise<void> {
    const oidcClients = this.options.oidcClients ?? new OpenIdClientFactory();
    const iconFetcher = this.options.iconFetcher ?? new IconFetcher({ store: new FileSystemIconStore(new DataPaths(this.options.settings.dataDir).iconCacheDir) });
    const app = await factory.create(NormalModeModule.forRoot({
      database, connector: this.connector, vault, config, oidcClients, iconFetcher, sessionLifetime: this.options.settings.sessionLifetime, experiments: this.options.settings.experiments, mediaLimits: this.options.settings.mediaLimits, themes,
      ...(this.options.frameProbe === undefined ? {} : { frameProbe: this.options.frameProbe }),
      ...(this.options.jobTickMs === undefined ? {} : { jobTickMs: this.options.jobTickMs }),
      ...(this.options.releasesFetch === undefined ? {} : { releasesFetch: this.options.releasesFetch }),
      ...(this.options.repositoryFetch === undefined ? {} : { repositoryFetch: this.options.repositoryFetch }),
      ...(this.options.plexTvUrl === undefined ? {} : { plexTvUrl: this.options.plexTvUrl }),
      ...(this.options.mailTransport === undefined ? {} : { mailTransport: this.options.mailTransport }),
    }));
    const appearance = app.get(AppearanceService);
    host.swap({
      handler: app.handler,
      pageContext: (request) => appearance.pageContext(request),
      close: async (): Promise<void> => {
        await app.close();
        await database.close();
      },
    });
    this.currentMode = "normal";
  }

  private running(host: AppHost, token: SetupToken | undefined): RunningServer {
    return {
      host,
      setupToken: token,
      mode: (): "setup" | "normal" => this.currentMode,
      close: async (): Promise<void> => {
        await host.close();
        if (this.currentMode === "setup") {
          await this.setupFlow?.dispose();
        }
      },
    };
  }

  private announceSetupToken(token: SetupToken): void {
    const line = "=".repeat(64);
    this.logger.warn(`\n${line}\n  Setup mode. Open the dashboard and enter this one-time setup token:\n\n    ${token.value}\n\n  It stops working once setup completes.\n${line}`);
  }
}
