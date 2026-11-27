/**
 * Purpose: Shapes of the API responses the shell and admin pages read.
 * Responsibilities: Mirror the server's response types (the server is the source of truth).
 * Public APIs: Me, Notice, SignInOptions, LoginResult, GroupSummary, UserView, OidcProviderView, AuditEntry,
 *              PasswordPolicy, IdentityMode
 * Dependencies: none
 */
export type Notice = "singleUserAutoLogin" | "recoverySession";

export interface Me {
  readonly principal:
    | { readonly kind: "guest" }
    | { readonly kind: "user"; readonly id: string; readonly username: string; readonly displayName: string; readonly sessionMethod: string };
  readonly permissions: readonly string[];
  readonly notices: readonly Notice[];
}

export type IdentityMode = "local" | "combined" | "idp";

export interface SignInOptions {
  readonly mode: IdentityMode;
  readonly localLogin: boolean;
  readonly providers: readonly { readonly slug: string; readonly displayName: string }[];
}

export type LoginResult = Me | { readonly mfaRequired: true; readonly challenge: string };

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
  readonly mappings: readonly { readonly externalGroup: string; readonly groupId: string }[];
}

export interface AuditEntry {
  readonly id: string;
  readonly occurredAt: string;
  readonly actorLabel: string;
  readonly action: string;
  readonly target: string | null;
  readonly details: Record<string, unknown> | null;
  readonly ipAddress: string | null;
}

export interface PasswordPolicy {
  readonly minLength: number;
  readonly requireUppercase: boolean;
  readonly requireLowercase: boolean;
  readonly requireDigit: boolean;
  readonly requireSymbol: boolean;
  readonly disallowUsername: boolean;
}

export const hasPermission = (me: Me, permission: string): boolean => me.permissions.includes("system.admin") || me.permissions.includes(permission);
