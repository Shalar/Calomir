/**
 * Purpose: Runs first-run setup as a small state machine: database step, then admin step, then done.
 * Responsibilities: Hold the setup token and the database opened during setup, serialize steps, hold a
 *                   TOTP secret being confirmed for the first admin, and call onComplete once so the host
 *                   can switch to normal mode without a restart. `finish` does the wizard's whole commit
 *                   (database, policy, admin, two-factor) in one call; `applyDatabase` + `createAdmin`
 *                   remain for scripted setups.
 * Public APIs: SetupFlow, SetupStep, SetupStatus, SetupFlowOptions
 * Dependencies: ./database-setup, ./first-admin, ./setup-token, ../auth/password-policy
 * Notes: HTTP-free so it can be extracted later (e.g. shared with the IdP). Screens live in frontend/setup.
 *        The wizard keeps everything in the browser until `finish`, so going back never leaves a half-used
 *        database behind. The pending TOTP secret lives only in memory and is gone if the process restarts.
 */
import { PasswordPolicyService, RECOMMENDED_PASSWORD_POLICY, type PasswordPolicy } from "../auth/password-policy.js";
import { newTotpSecret, otpauthUri, verifyTotpCode } from "../auth/totp.js";
import type { DatabaseHandle } from "../db/database-handle.js";
import { ConflictError, InvalidInputError } from "../errors/app-errors.js";
import type { DatabaseCheckResult, DatabaseSetup } from "./database-setup.js";
import { FirstAdminCreator, type FirstAdminInput } from "./first-admin.js";
import type { SetupToken } from "./setup-token.js";

export type SetupStep = "database" | "admin" | "complete";

export interface SetupStatus {
  readonly step: SetupStep;
  readonly defaultDatabaseUrl: string;
  readonly usesEnvironmentUrl: boolean;
  readonly passwordPolicy: PasswordPolicy | undefined;
  /** What the wizard proposes as the default policy (NIST SP 800-63B-4). */
  readonly recommendedPolicy: PasswordPolicy;
  /** True when single-user mode is enabled, so the first admin may have no password. */
  readonly passwordOptional: boolean;
}

export interface SetupFinishInput {
  /** Required while the step is "database"; ignored once a database is in place. */
  readonly database: { readonly url: string; readonly acknowledgeForeignTables: boolean } | undefined;
  readonly policy: PasswordPolicy;
  readonly admin: Omit<FirstAdminInput, "policy" | "totp">;
  /** Include the TOTP secret confirmed with verifyMfa. */
  readonly mfa: boolean;
}

export interface SetupFinishResult {
  /** The chosen database already had a dashboard with an administrator: it was used as is. */
  readonly alreadySetUp: boolean;
  readonly recoveryCodes: readonly string[];
}

export interface MfaStart {
  readonly secret: string;
  readonly otpauthUri: string;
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
  private pendingTotp: { readonly secret: string; confirmedStep: number | undefined } | undefined;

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
      recommendedPolicy: RECOMMENDED_PASSWORD_POLICY,
      passwordOptional: this.options.allowPasswordlessAdmin,
    };
  }

  /** Makes a new TOTP secret for the first admin (replacing any earlier one); confirm it with verifyMfa. */
  public startMfa(username: string): MfaStart {
    this.assertNotComplete();
    const secret = newTotpSecret();
    this.pendingTotp = { secret, confirmedStep: undefined };
    return { secret, otpauthUri: otpauthUri(username, secret) };
  }

  public async verifyMfa(code: string): Promise<void> {
    await this.serialized(async () => {
      this.assertNotComplete();
      const pending = this.pendingTotp;
      if (pending === undefined) {
        throw new ConflictError("Start two-factor setup first.");
      }
      const step = await verifyTotpCode(pending.secret, code, pending.confirmedStep);
      if (step === undefined) {
        throw new InvalidInputError("That code isn't right. Check the time on your device and try again.");
      }
      pending.confirmedStep = step;
    });
  }

  /** The wizard's commit: database (if not chosen yet), default policy, first admin and their two-factor. */
  public async finish(input: SetupFinishInput): Promise<SetupFinishResult> {
    return this.serialized(async () => {
      this.assertNotComplete();
      const pending = this.pendingTotp;
      if (input.mfa && pending?.confirmedStep === undefined) {
        throw new InvalidInputError("Two-factor sign-in isn't confirmed yet.", ["Enter a code from your authenticator app to confirm two-factor sign-in."]);
      }
      const totp = input.mfa && pending?.confirmedStep !== undefined ? { secret: pending.secret, lastUsedStep: pending.confirmedStep } : undefined;
      // Check what can be checked before touching the database, so a mistake leaves nothing behind.
      FirstAdminCreator.precheck({ ...input.admin, policy: input.policy, totp }, this.options.allowPasswordlessAdmin);
      let database = this.database;
      if (database === undefined) {
        if (input.database === undefined) {
          throw new ConflictError("Choose a database first.");
        }
        database = await this.options.databaseSetup.apply(input.database.url, input.database.acknowledgeForeignTables);
        this.database = database;
        if (await this.options.firstAdmin.isSetupComplete(database)) {
          await this.complete(database);
          return { alreadySetUp: true, recoveryCodes: [] };
        }
      }
      const created = await this.options.firstAdmin.create(database, { ...input.admin, policy: input.policy, totp }, this.options.allowPasswordlessAdmin);
      this.pendingTotp = undefined;
      await this.complete(database);
      return { alreadySetUp: false, recoveryCodes: created.recoveryCodes };
    });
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
        await this.complete(database);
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
      await this.complete(database);
    });
  }

  /** Releases the database if setup is abandoned (e.g. the process shuts down mid-setup). */
  public async dispose(): Promise<void> {
    if (!this.completed && this.database !== undefined) {
      await this.database.close();
    }
  }

  private async complete(database: DatabaseHandle): Promise<void> {
    this.completed = true;
    await this.options.onComplete(database);
  }

  private assertNotComplete(): void {
    if (this.completed) {
      throw new ConflictError("Setup is already complete.");
    }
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
