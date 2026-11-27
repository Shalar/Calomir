/**
 * Purpose: Runs first-run setup as a small state machine: database step, then admin step, then done.
 * Responsibilities: Hold the setup token and the database opened during setup, serialize steps, and
 *                   call onComplete once so the host can switch to normal mode without a restart.
 * Public APIs: SetupFlow, SetupStep, SetupStatus, SetupFlowOptions
 * Dependencies: ./database-setup, ./first-admin, ./setup-token, ../auth/password-policy
 * Notes: HTTP-free so it can be extracted later (e.g. shared with the IdP). Screens live in frontend/setup.
 */
import { PasswordPolicyService, type PasswordPolicy } from "../auth/password-policy.js";
import type { DatabaseHandle } from "../db/database-handle.js";
import { ConflictError } from "../errors/app-errors.js";
import type { DatabaseCheckResult, DatabaseSetup } from "./database-setup.js";
import type { FirstAdminCreator, FirstAdminInput } from "./first-admin.js";
import type { SetupToken } from "./setup-token.js";

export type SetupStep = "database" | "admin" | "complete";

export interface SetupStatus {
  readonly step: SetupStep;
  readonly defaultDatabaseUrl: string;
  readonly usesEnvironmentUrl: boolean;
  readonly passwordPolicy: PasswordPolicy | undefined;
  /** True when single-user mode is enabled, so the first admin may have no password. */
  readonly passwordOptional: boolean;
}

export interface SetupFlowOptions {
  readonly token: SetupToken;
  readonly databaseSetup: DatabaseSetup;
  readonly firstAdmin: FirstAdminCreator;
  readonly defaultDatabaseUrl: string;
  readonly usesEnvironmentUrl: boolean;
  readonly allowPasswordlessAdmin: boolean;
  /** An already-configured database whose first admin is missing (setup interrupted earlier). */
  readonly existingDatabase: DatabaseHandle | undefined;
  readonly onComplete: (database: DatabaseHandle) => Promise<void>;
}

export class SetupFlow {
  private database: DatabaseHandle | undefined;
  private completed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly policies = new PasswordPolicyService();

  public constructor(private readonly options: SetupFlowOptions) {
    this.database = options.existingDatabase;
  }

  public get token(): SetupToken {
    return this.options.token;
  }

  public get step(): SetupStep {
    if (this.completed) {
      return "complete";
    }
    return this.database === undefined ? "database" : "admin";
  }

  public async status(): Promise<SetupStatus> {
    return {
      step: this.step,
      defaultDatabaseUrl: this.options.defaultDatabaseUrl,
      usesEnvironmentUrl: this.options.usesEnvironmentUrl,
      passwordPolicy: this.database === undefined ? undefined : await this.policies.load(this.database.fork()),
      passwordOptional: this.options.allowPasswordlessAdmin,
    };
  }

  public async checkDatabase(url: string): Promise<DatabaseCheckResult> {
    return this.serialized(async () => {
      this.assertStep("database");
      return this.options.databaseSetup.check(url);
    });
  }

  /** Saves and migrates the database. Completes setup at once if that database already has an admin. */
  public async applyDatabase(url: string, acknowledgeForeignTables: boolean): Promise<SetupStep> {
    return this.serialized(async () => {
      this.assertStep("database");
      const database = await this.options.databaseSetup.apply(url, acknowledgeForeignTables);
      this.database = database;
      if (await this.options.firstAdmin.isSetupComplete(database)) {
        await this.finish(database);
      }
      return this.step;
    });
  }

  public async createAdmin(input: FirstAdminInput): Promise<void> {
    await this.serialized(async () => {
      this.assertStep("admin");
      const database = this.database;
      if (database === undefined) {
        throw new ConflictError("Choose a database first.");
      }
      await this.options.firstAdmin.create(database, input, this.options.allowPasswordlessAdmin);
      await this.finish(database);
    });
  }

  /** Releases the database if setup is abandoned (e.g. the process shuts down mid-setup). */
  public async dispose(): Promise<void> {
    if (!this.completed && this.database !== undefined) {
      await this.database.close();
    }
  }

  private async finish(database: DatabaseHandle): Promise<void> {
    this.completed = true;
    await this.options.onComplete(database);
  }

  private assertStep(expected: SetupStep): void {
    if (this.step !== expected) {
      throw new ConflictError(this.step === "complete" ? "Setup is already complete." : `Setup is at the ${this.step} step.`);
    }
  }

  private async serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
