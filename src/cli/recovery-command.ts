/**
 * Purpose: The `recover` command's logic, separate from argument parsing so tests can run it in-process.
 * Responsibilities: Open the configured database (without migrating), check setup is complete, pick an admin,
 *                   issue a one-time recovery token, audit it, and return the link.
 * Public APIs: RecoveryCommand, RecoveryLink, RecoveryCommandError
 * Dependencies: @nestjs/core, ../app/normal-mode.module, ../auth/recovery.service, ../config/*, ../db/*
 * Notes: Reuses the normal-mode wiring through a Nest application context (no HTTP listener). It never
 *        migrates, so it can't change the schema under a running server.
 */
import { ConnectionUrlParser, DatabaseConnector } from "@diademwom/db";
import { NestFactory } from "@nestjs/core";
import { ThemeCatalog } from "../themes/theme-catalog.js";
import { NormalModeModule } from "../app/normal-mode.module.js";
import { AuditLog } from "../audit/audit-log.js";
import { CHALLENGE_LIMITS } from "../auth/login-challenge.service.js";
import { OpenIdClientFactory } from "../auth/oidc/openid-client-adapter.js";
import { PasswordHasher } from "../auth/password-hasher.js";
import { RecoveryService } from "../auth/recovery.service.js";
import { ConfigStore } from "../config/config-store.js";
import { DataPaths } from "../config/data-paths.js";
import type { RuntimeSettings } from "../config/runtime-settings.js";
import { DatabaseHandle } from "../db/database-handle.js";
import { DatabaseOpener } from "../db/database-opener.js";
import { SecretVault } from "../secrets/secret-vault.js";
import { FirstAdminCreator } from "../setup/first-admin.js";
import { FileSystemIconStore, IconFetcher } from "@diademwom/icon-resolver/server";

export class RecoveryCommandError extends Error {}

export interface RecoveryLink {
  readonly username: string;
  readonly url: string;
  readonly expiresInMinutes: number;
}

export interface RecoveryRequest {
  readonly username: string | undefined;
  readonly baseUrl: string;
}

export class RecoveryCommand {
  public constructor(private readonly settings: RuntimeSettings) {}

  public async run(request: RecoveryRequest): Promise<RecoveryLink> {
    const paths = new DataPaths(this.settings.dataDir);
    const configStore = new ConfigStore(paths, this.settings.databaseUrl);
    const config = configStore.load();
    const url = configStore.resolveDatabaseUrl(config);
    if (url === undefined) {
      throw new RecoveryCommandError("Setup hasn't chosen a database yet. Finish setup with the setup token first.");
    }
    const connector = new DatabaseConnector();
    const orm = await new DatabaseOpener(connector, this.settings.migrationsDir).connect(url);
    const database = new DatabaseHandle(orm, new ConnectionUrlParser().parse(url).dialect);
    try {
      if (!(await new FirstAdminCreator(new PasswordHasher()).isSetupComplete(database))) {
        throw new RecoveryCommandError("Setup isn't complete. Finish setup with the setup token first.");
      }
      const app = await NestFactory.createApplicationContext(
        NormalModeModule.forRoot({ database, connector, vault: SecretVault.openOrCreate(paths), config, oidcClients: new OpenIdClientFactory(), iconFetcher: new IconFetcher({ store: new FileSystemIconStore(paths.iconCacheDir) }), sessionLifetime: this.settings.sessionLifetime, themes: await ThemeCatalog.create() }),
        // Nest types its options as a class, but its API takes a plain object.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
        { logger: false, abortOnError: false },
      );
      try {
        const recovery = app.get(RecoveryService);
        const target = await recovery.findAdmin(request.username);
        const token = await recovery.issue(target);
        await app.get(AuditLog).record({
          actor: { kind: "system", label: "recovery-cli" },
          action: "auth.recovery.issued",
          target: target.userId,
          details: { username: target.username },
        });
        return {
          username: target.username,
          url: `${request.baseUrl.replace(/\/+$/, "")}/recover#${token}`,
          expiresInMinutes: CHALLENGE_LIMITS.recoveryLifetimeMs / 60_000,
        };
      } finally {
        await app.close();
      }
    } finally {
      await database.close();
    }
  }
}
