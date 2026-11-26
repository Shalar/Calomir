/**
 * Purpose: The database step of first-run setup.
 * Responsibilities: Verify a URL with @diademwom/db, report tables the dashboard doesn't own, and on
 *                   apply: re-verify, refuse unacknowledged foreign tables, save settings, then migrate.
 * Public APIs: DatabaseSetup, DatabaseCheckResult
 * Dependencies: @diademwom/db, ../config/config-store, ../db/database-opener, ../db/table-ownership
 * Notes: Nothing is saved unless every verify() check passes. With DATABASE_URL set, the submitted
 *        URL is ignored and nothing is written to the config file.
 */
import type { DatabaseConnector, VerificationReport } from "@diademwom/db";
import type { ConfigStore } from "../config/config-store.js";
import type { DatabaseHandle } from "../db/database-handle.js";
import type { DatabaseOpener } from "../db/database-opener.js";
import { ConnectionUrlParser } from "@diademwom/db";
import { TableOwnership } from "../db/table-ownership.js";
import { ConflictError, VerificationFailedError } from "../errors/app-errors.js";

export interface DatabaseCheckResult {
  readonly report: VerificationReport;
  /** Tables in the target database that the dashboard doesn't own. They are never modified. */
  readonly foreignTables: readonly string[];
  readonly usesEnvironmentUrl: boolean;
}

export class DatabaseSetup {
  private readonly ownership = new TableOwnership();

  public constructor(
    private readonly connector: DatabaseConnector,
    private readonly opener: DatabaseOpener,
    private readonly configStore: ConfigStore,
    private readonly environmentUrl: string | undefined,
  ) {}

  public async check(submittedUrl: string): Promise<DatabaseCheckResult> {
    const url = this.effectiveUrl(submittedUrl);
    const report = await this.connector.verify({ url });
    const foreignTables = report.ok ? await this.listForeignTables(url) : [];
    return { report, foreignTables, usesEnvironmentUrl: this.environmentUrl !== undefined };
  }

  /** Verifies again, saves the settings and migrates. Returns the open database for the next step. */
  public async apply(submittedUrl: string, acknowledgeForeignTables: boolean): Promise<DatabaseHandle> {
    const result = await this.check(submittedUrl);
    if (!result.report.ok) {
      throw new VerificationFailedError("The database didn't pass verification. Nothing was saved.");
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

  private async listForeignTables(url: string): Promise<string[]> {
    const orm = await this.opener.connect(url);
    try {
      return await this.ownership.listForeignTables(orm, new ConnectionUrlParser().parse(url).dialect);
    } finally {
      await orm.close(true);
    }
  }
}
