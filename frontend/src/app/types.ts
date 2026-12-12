/**
 * Purpose: Shapes of the API responses the shell and admin pages read.
 * Responsibilities: Mirror the server's response types (the server is the source of truth).
 * Public APIs: Me, Notice, SignInOptions, LoginResult, GroupSummary, UserView, OidcProviderView, AuditEntry,
 *              PasswordPolicy, IdentityMode, UserMenu, MenuItemView, MenuFolderView, AdminMenu, AdminMenuEntry, WidgetSummary, GroupName,
 *              PersonName
 * Dependencies: none
 */
export type Notice = "singleUserAutoLogin" | "recoverySession";

export interface Me {
  readonly principal:
    | { readonly kind: "guest" }
    | {
      readonly kind: "user"; readonly id: string; readonly username: string; readonly displayName: string; readonly sessionMethod: string;
      /** "oidc": a provider manages this account's sign-in, password and two-factor sign-in. */
      readonly source: "local" | "oidc";
      /** Display names of the providers the account is linked to. */
      readonly providers: readonly string[];
    };
  readonly permissions: readonly string[];
  readonly notices: readonly Notice[];
  /** What the user must do before anything else; the server refuses other requests until then. */
  readonly requiredActions: { readonly actions: readonly ("changePassword" | "setUpMfa")[]; readonly fromGroups: readonly string[] };
  /** The user's own interface language; null means automatic (and for guests). */
  readonly language: string | null;
  /** The instance default language: used when the device's language isn't supported. */
  readonly defaultLanguage: string;
  /** Show apps' up/down badges on menu icons (menu.status and the user's preference). */
  readonly menuStatus: boolean;
  /** "See as": whose view this session previews (read only), or null. */
  readonly preview: { readonly kind: "group" | "user" | "guest"; readonly id: string | null; readonly name: string } | null;
}

export type IdentityMode = "local" | "combined" | "idp";

export type SignInMethod = { readonly kind: "provider"; readonly slug: string; readonly displayName: string } | { readonly kind: "local" };

export interface SignInOptions {
  readonly mode: IdentityMode;
  readonly localLogin: boolean;
  /** The enabled providers, in sign-in order. */
  readonly providers: readonly { readonly slug: string; readonly displayName: string }[];
  /** Every method in sign-in order, Local accounts included. */
  readonly methods: readonly SignInMethod[];
  /** Whether a provider is tried automatically (it sits above Local accounts). */
  readonly automatic: boolean;
  /** "Forgot your password?" works (email is set up). */
  readonly passwordReset: boolean;
}

export type LoginResult = Me | { readonly mfaRequired: true; readonly challenge: string };

/** A group's id, key and name, for pickers (GET /api/admin/menu/groups, /api/admin/widgets/groups). */
export interface GroupName {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  /** Groups this one inherits from directly. */
  readonly parents: readonly string[];
}

/** A user, as pickers that can name individual people list them (names only). */
export interface PersonName {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly disabled: boolean;
}

export interface GroupSummary {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly description: string | null;
  readonly builtin: boolean;
  readonly parents: readonly string[];
  readonly permissions: readonly string[];
  readonly members: readonly { readonly userId: string; readonly source: string }[];
}

export interface UserView {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly source: string;
  readonly disabled: boolean;
  readonly hasPassword: boolean;
  readonly mfaEnabled: boolean;
  readonly groups: readonly { readonly groupId: string; readonly source: string }[];
  /** Permissions this user holds that the viewer doesn't: if any, the viewer can't change them (the server refuses). */
  readonly locked: readonly string[];
  /** A single sign-on user with the same email as one local user (a first sign-in that didn't link). */
  readonly sameEmailAs: { readonly id: string; readonly username: string } | null;
}

export interface OidcProviderView {
  readonly id: string;
  readonly slug: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly hasClientSecret: boolean;
  readonly scopes: string;
  readonly groupsClaim: string;
  readonly usernameClaim: string;
  readonly enabled: boolean;
  readonly allowInsecureHttp: boolean;
  readonly linkByVerifiedEmail: boolean;
  readonly trustEmails: boolean;
  readonly mappings: readonly { readonly externalGroup: string; readonly groupId: string }[];
}

export interface AuditEntry {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorLabel: string;
  readonly action: string;
  readonly target: string | null;
  /** The target's current name, when it's something people name and still exists. */
  readonly targetLabel: string | null;
  readonly details: Record<string, unknown> | null;
  readonly ipAddress: string | null;
}

export interface PasswordPolicy {
  readonly minLength: number;
  readonly minUppercase: number;
  readonly minLowercase: number;
  readonly minDigits: number;
  readonly minSymbols: number;
  /** Minimum strength score 0–4 (0 = no requirement). */
  readonly minStrength: number;
  readonly disallowUsername: boolean;
  readonly requireMfa: boolean;
}

/** The policy that applies to one user, and the groups whose policies made it stricter than the default. */
export interface EffectivePasswordPolicy {
  readonly policy: PasswordPolicy;
  readonly fromGroups: readonly string[];
}

/** One permission from the server's catalog. */
export interface PermissionInfo {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  /** Set for a refinement: the permission it refines (shown under it, needed for it to work). */
  readonly parent?: string;
  readonly grantedWithParent?: boolean;
}

export const hasPermission = (me: Me, permission: string): boolean => me.permissions.includes("system.admin") || me.permissions.includes(permission);

export type MenuOpenMode = "frame" | "tab";
export type FrameStatus = "allowed" | "blocked" | "unknown";

export interface MenuItemView {
  readonly kind: "item";
  readonly id: string;
  readonly label: string;
  readonly url: string;
  /** The origin of the app's ping (internal) address, if it has one: a widget's link on it opens in this app. */
  readonly pingOrigin: string | null;
  readonly openMode: MenuOpenMode;
  readonly icon: string | null;
  readonly frameStatus: FrameStatus | null;
}

export interface MenuFolderView {
  readonly kind: "folder";
  readonly id: string;
  readonly label: string;
  readonly icon: string | null;
  readonly items: readonly MenuItemView[];
}

/** The signed-in user's (or guest's) menu, already filtered by the server. */
export interface UserMenu {
  readonly entries: readonly (MenuFolderView | MenuItemView)[];
}

/** One entry of the full menu as admins edit it. */
export interface AdminMenuEntry {
  readonly id: string;
  readonly kind: "folder" | "item";
  readonly parentId: string | null;
  readonly label: string;
  readonly url: string | null;
  readonly pingUrl: string | null;
  readonly openMode: MenuOpenMode;
  readonly icon: string | null;
  readonly enabled: boolean;
  readonly frameStatus: FrameStatus | null;
  readonly version: number;
  readonly allowGroups: readonly string[];
  readonly denyGroups: readonly string[];
  /** Individual people allowed or denied, on top of the groups. */
  readonly allowUsers: readonly string[];
  readonly denyUsers: readonly string[];
  readonly children: readonly AdminMenuEntry[];
}

export interface AdminMenu {
  readonly menuVersion: number;
  readonly entries: readonly AdminMenuEntry[];
}

/** A widget on Home the viewer may see (GET /api/widgets). */
export interface WidgetSummary {
  readonly id: string;
  readonly title: string;
  readonly package: string;
  /** The sandboxed UI's address. */
  readonly ui: string;
  readonly minHeight: number;
  /** How wide it would like to be; the board caps it at the columns that fit (one on a phone). */
  readonly width: "normal" | "wide" | "full";
  /** Where its frame stops growing (px): it scrolls inside, or on a phone folds behind "Show more". Null: full height. */
  readonly maxHeight: number | null;
  /** Offer "Your sources": the viewer may add their own here, or has some. */
  readonly ownSources: boolean;
  /** Offer "Sign in": the widget has services each person signs in to themselves. */
  readonly signIn: boolean;
}
