/**
 * Purpose: Typed calls to the setup routes, adding the setup token header to each.
 * Responsibilities: Status, database check/apply, and admin creation.
 * Public APIs: SetupApi, SetupStatus, DatabaseCheck, VerifyCheck
 * Dependencies: ../api/http
 * Notes: Types mirror the server's responses; the server is the source of truth.
 */
import { getJson, postJson } from "../api/http.js";

export interface PasswordPolicy {
  readonly minLength: number;
}

export interface SetupStatus {
  readonly step: "database" | "admin" | "complete";
  readonly defaultDatabaseUrl: string;
  readonly usesEnvironmentUrl: boolean;
  readonly passwordPolicy?: PasswordPolicy;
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
  readonly usesEnvironmentUrl: boolean;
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

  public createAdmin(input: AdminInput): Promise<{ step: SetupStatus["step"] }> {
    return postJson("/api/setup/admin", input, this.headers());
  }

  private headers(): Record<string, string> {
    return { "X-Setup-Token": this.token };
  }
}
