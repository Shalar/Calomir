/**
 * Purpose: The database step of first-run setup.
 * Responsibilities: Verify a URL with @diademwom/db, report tables the dashboard doesn't own and whether it
 *                   already holds a dashboard install (or one from before 1.1.0-alpha.9, which can't be used), and on
 *                   apply: re-verify, refuse an older install, one set up with another master.key and unacknowledged
 *                   foreign tables, save settings, then migrate.
 * Public APIs: DatabaseSetup, DatabaseCheckResult
 * Dependencies: @diademwom/db, ../config/config-store, ../db/database-opener, ../db/table-ownership, ../secrets/vault-check
 * Notes: Nothing is saved unless every verify() check passes. With DATABASE_URL set, the submitted
 *        URL is ignored and nothing is written to the config file.
 */
import type { DatabaseConnector, VerificationReport } from "@diademwom/db";
import type { ConfigStore } from "../config/config-store.js";
import type { DatabaseHandle } from "../db/database-handle.js";
import { OLDER_DATABASE, type DatabaseOpener } from "../db/database-opener.js";
import type { SecretVault } from "../secrets/secret-vault.js";
import { VaultCheck } from "../secrets/vault-check.js";

/** Why an installation set up with another key is refused. */
const OTHER_KEY = "This database holds a Calomir installation that was set up with a different master.key: its secrets need that key. Put that installation's master.key in this data directory and start Calomir again, or choose a new, empty database.";
import { ConnectionUrlParser } from "@diademwom/db";
import { MIGRATIONS_TABLE, TableOwnership } from "../db/table-ownership.js";
import { ConflictError, VerificationFailedError } from "../errors/app-errors.js";

export interface DatabaseCheckResult {
  readonly report: VerificationReport;
  /** Tables in the target database that the dashboard doesn't own. They are never modified. */
  readonly foreignTables: readonly string[];
  /** The database already holds the dashboard's tables (an earlier install, or a setup that stopped partway). */
  readonly existingInstallation: boolean;
  /** It holds an installation from a Calomir before 1.1.0-alpha.9, which this version can't continue. */
  readonly olderInstallation: boolean;
  /** It holds an installation set up with another master.key than this data directory's (its secrets need that one). */
  readonly otherKey: boolean;
  readonly usesEnvironmentUrl: boolean;
}

export class DatabaseSetup {
  private readonly ownership = new TableOwnership();

  public constructor(
    private readonly connector: DatabaseConnector,
    private readonly opener: DatabaseOpener,
    private readonly configStore: ConfigStore,
    private readonly environmentUrl: string | undefined,
    private readonly vault: SecretVault,
  ) {}

  public async check(submittedUrl: string): Promise<DatabaseCheckResult> {
    const url = this.effectiveUrl(submittedUrl);
    const report = await this.connector.verify({ url });
    const tables = report.ok ? await this.listTables(url) : { own: [], foreign: [], older: false, otherKey: false };
    return {
      report, foreignTables: tables.foreign, existingInstallation: tables.own.includes(MIGRATIONS_TABLE) && !tables.older && !tables.otherKey,
      olderInstallation: tables.older, otherKey: tables.otherKey,
      usesEnvironmentUrl: this.environmentUrl !== undefined,
    };
  }

  /** Verifies again, saves the settings and migrates. Returns the open database for the next step. */
  public async apply(submittedUrl: string, acknowledgeForeignTables: boolean): Promise<DatabaseHandle> {
    const result = await this.check(submittedUrl);
    if (!result.report.ok) {
      throw new VerificationFailedError("The database didn't pass verification. Nothing was saved.");
    }
    if (result.olderInstallation) {
      throw new ConflictError(OLDER_DATABASE);
    }
    // Checked before anything is saved, so a refused database leaves this instance as it was.
    if (result.otherKey) {
      throw new ConflictError(OTHER_KEY);
    }
    if (result.foreignTables.length > 0 && !acknowledgeForeignTables) {
      throw new ConflictError(
        `This database already has ${String(result.foreignTables.length)} table(s) that don't belong to the dashboard. Confirm to use it anyway; they won't be modified.`,
      );
    }
    const url = this.effectiveUrl(submittedUrl);
    if (this.environmentUrl === undefined) {
      const config = this.configStore.load();
      this.configStore.save({ ...config, database: { url } });
    }
    return this.opener.openAndMigrate(url);
  }

  private effectiveUrl(submittedUrl: string): string {
    return this.environmentUrl ?? submittedUrl;
  }

  private async listTables(url: string): Promise<{ own: string[]; foreign: string[]; older: boolean; otherKey: boolean }> {
    const orm = await this.opener.connect(url);
    try {
      const tables = await this.ownership.listTables(orm, new ConnectionUrlParser().parse(url).dialect);
      const installed = tables.own.includes(MIGRATIONS_TABLE);
      const older = installed && (await this.opener.isFromOlderCalomir(orm));
      const otherKey = installed && !older && (await new VaultCheck().matches(orm.em.fork(), this.vault)) === false;
      return { ...tables, older, otherKey };
    } finally {
      await orm.close(true);
    }
  }
}
