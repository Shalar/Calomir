/**
 * Purpose: Everything the setup wizard remembers between steps, and which of it survives a reload.
 * Responsibilities: The wizard's state shape and steps, a fresh state from the server's status, and saving or
 *                   restoring the non-secret parts in sessionStorage.
 * Public APIs: WizardStep, WIZARD_STEPS, WizardState, AdminDraft, MfaDraft, initialWizardState, saveDraft, restoreDraft,
 *              clearDraft, currentDatabaseUrl
 * Dependencies: ./database-url, ./setup-api
 * Notes: Passwords (database and admin) and the two-factor secret stay in memory only, so a reload asks for
 *        them again. Nothing is sent to the server until the Review step's Finish.
 */
import { buildDatabaseUrl, type DatabaseFields } from "./database-url.js";
import type { DatabaseCheck, PasswordPolicy, SetupStatus } from "./setup-api.js";

export type WizardStep = "database" | "policy" | "admin" | "mfa" | "review";

export const WIZARD_STEPS: readonly { readonly id: WizardStep; readonly label: string }[] = [
  { id: "database", label: "Database" },
  { id: "policy", label: "Password policy" },
  { id: "admin", label: "Administrator" },
  { id: "mfa", label: "Two-factor sign-in" },
  { id: "review", label: "Review" },
];

export interface AdminDraft {
  readonly username: string;
  readonly displayName: string;
  readonly email: string;
  readonly password: string;
  readonly confirm: string;
}

export interface MfaDraft {
  /** The admin chose to set it up now (always true when the policy requires it). */
  readonly wanted: boolean;
  readonly enrollment: { readonly secret: string; readonly otpauthUri: string; readonly username: string } | undefined;
  readonly confirmed: boolean;
}

export interface WizardState {
  readonly step: WizardStep;
  readonly database: DatabaseFields;
  readonly acknowledgedForeignTables: boolean;
  /** The last verification, and for which URL: editing the fields makes it stale. */
  readonly verified: { readonly url: string; readonly check: DatabaseCheck } | undefined;
  readonly policy: PasswordPolicy;
  readonly admin: AdminDraft;
  readonly mfa: MfaDraft;
}

const KEY = "calomir.setupDraft";

export function initialWizardState(status: SetupStatus): WizardState {
  return {
    step: status.step === "admin" ? "policy" : "database",
    database: { kind: "sqlite", file: status.defaultDatabaseUrl.replace(/^sqlite:/, ""), host: "", port: "", database: "", username: "", password: "", options: "" },
    acknowledgedForeignTables: false,
    verified: undefined,
    policy: status.recommendedPolicy,
    admin: { username: "", displayName: "", email: "", password: "", confirm: "" },
    mfa: { wanted: false, enrollment: undefined, confirmed: false },
  };
}

/** The URL the wizard will use; "" while the fields are incomplete. With DATABASE_URL set, any value works. */
export function currentDatabaseUrl(state: WizardState, status: SetupStatus): string {
  return status.usesEnvironmentUrl ? "environment" : buildDatabaseUrl(state.database);
}

interface Draft {
  readonly step: WizardStep;
  readonly database: Omit<DatabaseFields, "password">;
  readonly acknowledgedForeignTables: boolean;
  readonly policy: PasswordPolicy;
  readonly admin: Pick<AdminDraft, "username" | "displayName" | "email">;
  readonly mfaWanted: boolean;
}

export function saveDraft(state: WizardState): void {
  const database: Omit<DatabaseFields, "password"> = {
    kind: state.database.kind, file: state.database.file, host: state.database.host, port: state.database.port,
    database: state.database.database, username: state.database.username, options: state.database.options,
  };
  const draft: Draft = {
    step: state.step,
    database,
    acknowledgedForeignTables: state.acknowledgedForeignTables,
    policy: state.policy,
    admin: { username: state.admin.username, displayName: state.admin.displayName, email: state.admin.email },
    mfaWanted: state.mfa.wanted,
  };
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {
    // Storage unavailable: the wizard still works, it just forgets on reload.
  }
}

/** The saved draft over a fresh state. Anything unreadable is ignored (it's only a convenience). */
export function restoreDraft(fresh: WizardState): WizardState {
  let draft: Partial<Draft>;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw === null) {
      return fresh;
    }
    draft = JSON.parse(raw) as Partial<Draft>;
  } catch {
    return fresh;
  }
  const known = WIZARD_STEPS.some((entry) => entry.id === draft.step);
  return {
    ...fresh,
    // Resume where they were, but never before the policy step when the server already has a database.
    step: known && draft.step !== undefined && !(fresh.step === "policy" && draft.step === "database") ? draft.step : fresh.step,
    database: { ...fresh.database, ...(draft.database ?? {}), password: "" },
    acknowledgedForeignTables: draft.acknowledgedForeignTables === true,
    policy: { ...fresh.policy, ...(draft.policy ?? {}) },
    admin: { ...fresh.admin, ...(draft.admin ?? {}) },
    mfa: { ...fresh.mfa, wanted: draft.mfaWanted === true },
  };
}

export function clearDraft(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage unavailable.
  }
}
