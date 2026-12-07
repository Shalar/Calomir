/**
 * Purpose: Typed calls to the setup routes, adding the setup token header to each.
 * Responsibilities: Status, database check/apply, two-factor start/verify and the wizard's finish.
 * Public APIs: SetupApi, SetupStatus, DatabaseCheck, VerifyCheck
 * Dependencies: ../api/http
 * Notes: Types mirror the server's responses; the server is the source of truth.
 */
import { getJson, postJson } from "../api/http.js";
import type { PasswordPolicy } from "../app/types.js";

export type { PasswordPolicy } from "../app/types.js";

export interface SetupStatus {
  readonly step: "database" | "admin" | "complete";
  readonly defaultDatabaseUrl: string;
  readonly usesEnvironmentUrl: boolean;
  readonly passwordPolicy?: PasswordPolicy;
  readonly recommendedPolicy: PasswordPolicy;
  readonly passwordOptional: boolean;
}

export interface VerifyCheck {
  readonly name: string;
  readonly status: "passed" | "failed" | "skipped" | "notApplicable";
  readonly message: string;
}

export interface DatabaseCheck {
  readonly report: { readonly ok: boolean; readonly target?: string; readonly orderedChecks: readonly VerifyCheck[] };
  readonly foreignTables: readonly string[];
  readonly existingInstallation: boolean;
  /** An installation from a Calomir before 1.1.0-alpha.9, which this version can't continue. */
  readonly olderInstallation: boolean;
  /** An installation set up with another master.key than this data directory's. */
  readonly otherKey: boolean;
  readonly usesEnvironmentUrl: boolean;
}

export interface FinishInput {
  readonly database?: { readonly url: string; readonly acknowledgeForeignTables: boolean };
  readonly policy: PasswordPolicy;
  readonly admin: AdminInput;
  readonly mfa: boolean;
}

export interface FinishResult {
  readonly alreadySetUp: boolean;
  readonly recoveryCodes: readonly string[];
}

export interface AdminInput {
  readonly username: string;
  readonly displayName?: string;
  readonly email?: string;
  readonly password?: string;
}

export class SetupApi {
  public constructor(private readonly token: string) {}

  public status(): Promise<SetupStatus> {
    return getJson<SetupStatus>("/api/setup/status", this.headers());
  }

  public checkDatabase(url: string): Promise<DatabaseCheck> {
    return postJson<DatabaseCheck>("/api/setup/database/check", { url }, this.headers());
  }

  public applyDatabase(url: string, acknowledgeForeignTables: boolean): Promise<{ step: SetupStatus["step"] }> {
    return postJson("/api/setup/database", { url, acknowledgeForeignTables }, this.headers());
  }

  public startMfa(username: string): Promise<{ secret: string; otpauthUri: string }> {
    return postJson("/api/setup/mfa/start", { username }, this.headers());
  }

  public verifyMfa(code: string): Promise<void> {
    return postJson("/api/setup/mfa/verify", { code }, this.headers());
  }

  public finish(input: FinishInput): Promise<FinishResult> {
    return postJson("/api/setup/finish", input, this.headers());
  }

  private headers(): Record<string, string> {
    return { "X-Setup-Token": this.token };
  }
}
