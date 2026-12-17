/**
 * Purpose: Shapes of the widget admin API, as Settings → Widgets reads them.
 * Responsibilities: Mirror the server's package, manifest, widget and scope types (the server is the source of truth),
 *                   and the small pair helpers that match the server's (a secret's service and type).
 * Public APIs: Manifest, ManifestAction, SettingField, CallPermission, MediaLimitsView, ChosenValue, PackageView, AdminWidget, ServiceEntry, ScopeOption, ScopeSection, SecretChoice, SecretType,
 *              SecretSpec, ServiceKind, LoginSession, TemplateField, SecretKind, WidgetWidth, WidgetUi, serviceSlugOf, urlTypeOf, fitsKind,
 *              secretKindOf, widgetWidthOf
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
  readonly filters?: readonly { readonly name: string; readonly label: string }[];
  readonly people?: readonly { readonly id: string; readonly names: readonly string[]; readonly images: readonly string[]; readonly hidden: readonly string[] }[];
  readonly format?: "json" | "ics" | "feed" | "xml" | "metrics" | "image" | "status";
  /** Metrics actions: the metric names (or prefixes ending in "*") kept. */
  readonly metrics?: readonly string[];
  /** Body values: fixed ones are shown in the review. */
  readonly body?: Readonly<Record<string, { readonly type: string; readonly value?: unknown }>>;
  /** Values the widget passes into the body's fixed JSON; "object" ones are JSON it builds itself. */
  readonly inputs?: Readonly<Record<string, { readonly type: string }>>;
  readonly bodyFormat?: "json" | "form";
  /** Image actions: the image types they take ("svg" only when asked for). */
  readonly accept?: readonly string[];
}

export type SecretType = "key" | "login" | "template";

/** One value a template takes; a list field holds several (entries pick one). */
export interface TemplateField {
  readonly label: string;
  readonly help?: string;
  readonly list?: boolean;
}

/** A value a sign-in's answer gives, kept and sent back. */
export type KeepSpec = { readonly from: "cookie"; readonly names: readonly string[] } | { readonly from: "header"; readonly name: string } | { readonly from: "json"; readonly path: string; readonly sendAs: string };

/** How a login signs in when it isn't HTTP Basic on every request (the manifest's `session`). */
export interface LoginSession {
  readonly signIn?: { readonly method: "POST"; readonly path: string };
  readonly keep: KeepSpec;
  /** More values kept from the same sign-in (UniFi OS: a cookie and a CSRF header). */
  readonly alsoKeep?: readonly KeepSpec[];
  readonly handshakeStatus?: number;
  readonly basic?: boolean;
}

/** What a service needs to sign in (the manifest's `secret`): shapes the form an admin enters it in. */
export type SecretSpec =
  | { readonly type: "key"; readonly label?: string; readonly help?: string; readonly header?: string; readonly query?: string; readonly format?: string; readonly session?: LoginSession }
  | { readonly type: "login"; readonly label?: string; readonly help?: string; readonly session?: LoginSession; readonly digest?: boolean }
  | { readonly type: "template"; readonly label?: string; readonly help?: string; readonly fields: readonly TemplateField[] };

export interface ServiceKind {
  readonly label: string;
  /** The service it is, shared between widgets (defaults to the kind's name, lowercased). */
  readonly service?: string;
  readonly secret: SecretSpec;
  /** "base": the widget adds its paths to the address; "full": it reads the address as it is (a template's default). */
  readonly url?: "base" | "full";
  readonly testPath?: string;
  /** Each person signs in themselves: the admin gives only the address, with no shared secret. */
  readonly userSignIn?: boolean;
  /** How people sign in at the service itself, if they can. */
  readonly signInFlow?: "plex" | "jellyfin" | "oauth";
  /** With signInFlow "oauth": where people allow Calomir, and the scopes asked for (shown in review). */
  readonly oauth?: { readonly authorizeUrl?: string; readonly deviceUrl?: string; readonly tokenUrl: string; readonly scopes: readonly string[] };
}

/** The service a kind is, for matching secrets: its `service`, or its name lowercased (as the server says). */
export function serviceSlugOf(name: string, kind: ServiceKind): string {
  return kind.service ?? name.toLowerCase();
}

/** Whether the widget builds on the address ("base") or reads it as it is ("full"). */
export function urlTypeOf(kind: ServiceKind): "base" | "full" {
  return kind.url ?? (kind.secret.type === "template" ? "full" : "base");
}

/** A pair (service and secret type) installed widgets take, as "Add a secret" offers it. */
export interface SecretKind {
  readonly service: string;
  readonly type: SecretType;
  readonly label: string;
  readonly secret: SecretSpec;
  readonly url: "base" | "full";
  readonly widgets: readonly string[];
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
  /** Storage shared by everyone who sees the widget: its size in bytes and what it's for. */
  readonly sharedStorage?: { readonly size: number; readonly purpose: string };
  /** https:// prefixes of links it may open besides its services' addresses. */
  readonly links?: readonly string[];
  /** Its frame on Home: the width it asks for (or per option of one setting) and where it stops growing. */
  readonly ui?: WidgetUi;
}

/** How wide a widget would like to be on Home. */
export type WidgetWidth = "normal" | "wide" | "full";

export interface WidgetUi {
  readonly minHeight: number;
  readonly width?: WidgetWidth;
  readonly widthBy?: { readonly setting: string; readonly widths: Readonly<Record<string, WidgetWidth>> };
  readonly maxHeight?: number;
}

/** The width a widget asks for with these settings, as the server works it out (widget-layout.ts). */
export function widgetWidthOf(ui: WidgetUi | undefined, values: Readonly<Record<string, unknown>>): WidgetWidth {
  const chosen = ui?.widthBy === undefined ? undefined : values[ui.widthBy.setting];
  const picked = ui?.widthBy !== undefined && typeof chosen === "string" ? ui.widthBy.widths[chosen] : undefined;
  return picked ?? ui?.width ?? "normal";
}

/** A value the widget chooses in a call (widget-permissions.ts). */
export interface ChosenValue {
  readonly name: string;
  readonly where: "path" | "query" | "body";
  readonly type: string;
  readonly open: boolean;
  readonly below?: string;
  readonly choices?: readonly string[];
}

/** What one call lets the widget do, as the server works it out from the manifest (widget-permissions.ts). */
export interface CallPermission {
  readonly action: string;
  readonly service: string;
  readonly access: "read" | "write";
  readonly method: string;
  readonly path: string;
  readonly format: "json" | "ics" | "feed" | "xml" | "metrics" | "image" | "media" | "status";
  readonly chosen: readonly ChosenValue[];
  readonly sends: string;
  readonly bodyFormat: "json" | "form" | "xml";
  readonly keeps: readonly string[];
  readonly filters: readonly string[];
  readonly people: readonly string[];
  readonly svg: boolean;
  readonly scopedBy?: string;
  readonly media?: "camera" | "video" | "audio" | "hls" | "live";
  /** For a camera: the most frames a second it asks for. */
  readonly maxFps?: number;
}

/** How much media Calomir relays for widgets (GET /api/admin/widget-packages/media-limits). */
export interface MediaLimitsView {
  readonly streamsPerViewer: number;
  readonly streamsPerWidget: number;
  /** null: no cap. */
  readonly maxMbps: number | null;
}

/** A live stream Calomir keeps open for a widget (widget-permissions.ts). */
export interface StreamPermission {
  readonly name: string;
  readonly service: string;
  readonly protocol: "websocket" | "events";
  readonly path: string;
  readonly sends: readonly string[];
  readonly refresh: readonly string[];
}

export interface PackageView {
  readonly manifest: Manifest;
  readonly enabled: boolean;
  readonly approvedVersion: string | null;
  readonly needsApproval: boolean;
  readonly calls: readonly CallPermission[];
  readonly streams: readonly StreamPermission[];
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
  /** "" in the editor until one is chosen. */
  readonly secretId: string;
  /** For a template with a list field: the value this entry uses. */
  readonly choice?: string | undefined;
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
  /** How many people are signed in to each service entry they sign in to themselves, by entry id. */
  readonly signIns: Readonly<Record<string, number>>;
  /** Storage limits in bytes: per user (null without storage) and in total (null: unlimited). */
  readonly storagePerUser: number | null;
  readonly storageTotal: number | null;
  /** Who may add their own sources, how many each (null: the manifest's maximum), and internal origins they may use. */
  readonly sourceGroups: readonly string[];
  readonly sourceUsers: readonly string[];
  readonly personalMax: number | null;
  readonly personalOrigins: readonly string[];
  /** The admin's width and height cap on Home; null: what the manifest asks for. */
  readonly width: WidgetWidth | null;
  readonly maxHeight: number | null;
}

/** A data filter rule names a group or a single person. */
export type ScopeRuleTarget = { readonly groupId: string; readonly userId?: undefined; readonly scope: string } | { readonly userId: string; readonly groupId?: undefined; readonly scope: string };

/** A choice in a data filter: a value from the service, or "All" / "None" (kind set; the label is then English). */
export interface ScopeOption {
  readonly scope: string;
  readonly label: string;
  readonly kind?: "all" | "unset";
}

/** One data filter of one service entry: its choices, or why they couldn't be listed. */
export interface ScopeSection {
  /** "<entryId>:<filter>". */
  readonly key: string;
  readonly entryId: string;
  /** The service entry's name. */
  readonly section: string;
  readonly filter: string;
  /** The filter's name from the manifest. */
  readonly label: string;
  readonly options: readonly ScopeOption[];
  readonly error?: string;
  /** "people": the service's people views; options are the views ("anonymous", "self", "everyone"). */
  readonly kind?: "people";
  /** People views only: the service's accounts to link people to, when the widget lists them. */
  readonly accounts?: readonly { readonly id: string; readonly label: string }[];
  readonly accountsError?: string;
  /** People views only: the accounts say their email, so people can be linked by it. */
  readonly emailMatch?: boolean;
}

export interface SecretChoice {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  /** The service it's for, e.g. "sonarr". */
  readonly service: string;
  readonly allowedOrigins: readonly string[];
  /** A template's list values, which entries choose from; null otherwise. */
  readonly choices: readonly string[] | null;
}

/** Whether a saved secret fits a service kind: the same type and the same service. */
export function fitsKind(secret: SecretChoice, name: string, kind: ServiceKind): boolean {
  return secret.type === kind.secret.type && secret.service === serviceSlugOf(name, kind);
}

/** The pair a service kind takes, for the New secret dialog. */
export function secretKindOf(name: string, kind: ServiceKind, widget: string): SecretKind {
  return { service: serviceSlugOf(name, kind), type: kind.secret.type, label: kind.label, secret: kind.secret, url: urlTypeOf(kind), widgets: [widget] };
}
