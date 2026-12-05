/**
 * Purpose: Shapes of the widget admin API, as Settings → Widgets reads them.
 * Responsibilities: Mirror the server's package, manifest, widget and scope types (the server is the source of truth).
 * Public APIs: Manifest, ManifestAction, SettingField, PackageView, AdminWidget, ServiceEntry, ScopeOption, ScopeSection, SecretChoice, SecretType, SecretSpec, ServiceKind, LoginSession
 * Dependencies: none
 */
export type SettingField =
  | { readonly type: "number"; readonly key: string; readonly label: string; readonly min: number; readonly max: number; readonly default: number }
  | { readonly type: "boolean"; readonly key: string; readonly label: string; readonly default: boolean }
  | { readonly type: "text"; readonly key: string; readonly label: string; readonly maxLength: number; readonly default: string }
  | { readonly type: "enum"; readonly key: string; readonly label: string; readonly options: readonly string[]; readonly default: string }
  | { readonly type: "services"; readonly key: string; readonly label: string; readonly kinds: readonly string[]; readonly min: number; readonly max: number;
    /** Kinds people may add as their own sources, and at most how many each. */
    readonly perUser?: { readonly kinds: readonly string[]; readonly max: number } };

export interface ManifestAction {
  readonly name: string;
  readonly service: string;
  readonly access: "read" | "write";
  readonly method: string;
  readonly path: string;
  readonly fields: readonly string[];
  readonly scope?: { readonly kind: "tags"; readonly itemTagsPath: string };
  readonly format?: "json" | "ics" | "feed" | "xml" | "metrics" | "image" | "status";
  /** Metrics actions: the metric names (or prefixes ending in "*") kept. */
  readonly metrics?: readonly string[];
  /** Body values: fixed ones are shown in the review. */
  readonly body?: Readonly<Record<string, { readonly type: string; readonly value?: unknown }>>;
  readonly bodyFormat?: "json" | "form";
  /** Image actions: the image types they take ("svg" only when asked for). */
  readonly accept?: readonly string[];
}

export type SecretType = "key" | "login" | "address";

/** How a login signs in when it isn't HTTP Basic on every request (the manifest's `session`). */
export interface LoginSession {
  readonly signIn?: { readonly method: "POST"; readonly path: string };
  readonly keep: { readonly from: "cookie"; readonly names: readonly string[] } | { readonly from: "header"; readonly name: string } | { readonly from: "json"; readonly path: string; readonly sendAs: string };
  readonly handshakeStatus?: number;
  readonly basic?: boolean;
}

/** What a service needs to sign in (the manifest's `secret`): shapes the form an admin enters it in. */
export type SecretSpec =
  | { readonly type: "key"; readonly label?: string; readonly help?: string; readonly header?: string; readonly query?: string; readonly format?: string }
  | { readonly type: "login"; readonly label?: string; readonly help?: string; readonly session?: LoginSession }
  | { readonly type: "address"; readonly label?: string; readonly help?: string }
  | { readonly type: "none"; readonly label?: never; readonly help?: never };

export interface ServiceKind {
  readonly label: string;
  readonly secret: SecretSpec;
  /** "base": the widget adds its paths to the address; "full": it reads the address as it is. None when the secret is the address. */
  readonly url?: "base" | "full";
  readonly testPath?: string;
}

export interface Manifest {
  readonly id: string;
  readonly version: string;
  /** Minimum app versions, e.g. { calomir: "1.1.0-alpha.4" }. */
  readonly requires?: Readonly<Record<string, string>>;
  readonly title: string;
  readonly description: string;
  readonly services: Readonly<Record<string, ServiceKind>>;
  readonly settings: readonly SettingField[];
  readonly actions: readonly ManifestAction[];
  /** Per-user storage: the recommended size in bytes and what it's for. */
  readonly storage?: { readonly perUser: number; readonly purpose: string };
  /** https:// prefixes of links it may open besides its services' addresses. */
  readonly links?: readonly string[];
}

export interface PackageView {
  readonly manifest: Manifest;
  readonly enabled: boolean;
  readonly approvedVersion: string | null;
  readonly needsApproval: boolean;
  readonly installedAt: string;
  readonly sha256: string | null;
  readonly sourceRepo: string | null;
  readonly widgets: number;
}

export interface ServiceEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly url: string;
  /** "" (in the editor) or absent (stored) for a service whose kind takes no secret. */
  readonly secretId: string;
}

export interface AdminWidget {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly version: number;
  readonly allowGroups: readonly string[];
  /** Allowed groups that may also change data (the rest are read only). */
  readonly writeGroups: readonly string[];
  /** Individual people who see it, and those who may also change data. */
  readonly allowUsers: readonly string[];
  readonly writeUsers: readonly string[];
  readonly scopeRules: readonly ScopeRuleTarget[];
  /** Storage limits in bytes: per user (null without storage) and in total (null: unlimited). */
  readonly storagePerUser: number | null;
  readonly storageTotal: number | null;
  /** Who may add their own sources, how many each (null: the manifest's maximum), and internal origins they may use. */
  readonly sourceGroups: readonly string[];
  readonly sourceUsers: readonly string[];
  readonly personalMax: number | null;
  readonly personalOrigins: readonly string[];
}

/** A data filter rule names a group or a single person. */
export type ScopeRuleTarget = { readonly groupId: string; readonly userId?: undefined; readonly scope: string } | { readonly userId: string; readonly groupId?: undefined; readonly scope: string };

export interface ScopeOption {
  readonly scope: string;
  readonly label: string;
}

/** One service's filter: its tags ("No tag" first), or why they couldn't be listed. */
export interface ScopeSection {
  readonly entryId: string;
  readonly section: string;
  readonly options: readonly ScopeOption[];
  readonly error?: string;
}

export interface SecretChoice {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  readonly allowedOrigins: readonly string[];
}
