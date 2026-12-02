/**
 * Purpose: The identity a request acts as: a signed-in user, or the built-in Guest.
 * Responsibilities: Define Principal and helpers to build and describe one.
 * Public APIs: Principal, UserPrincipal, GuestPrincipal, GUEST_PRINCIPAL, describePrincipal
 * Dependencies: none
 * Notes: Every request has a principal. Guest's only group is the built-in `guest` group,
 *        which every signed-in user also inherits.
 */
export interface GuestPrincipal {
  readonly kind: "guest";
}

/** "See as": whose view an admin is previewing (read only; it never grants the admin anything). */
export interface Preview {
  readonly kind: "group" | "user" | "guest";
  /** The group's or user's id; null for a signed-out visitor. */
  readonly id: string | null;
}

export interface UserPrincipal {
  readonly kind: "user";
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
  /** Empty for single-user auto-login, which has no session row. */
  readonly sessionId: string;
  readonly sessionMethod: "local" | "oidc" | "recovery" | "single-user";
  /** Set while this session previews someone else's view. */
  readonly preview?: Preview;
}

export type Principal = GuestPrincipal | UserPrincipal;

export const GUEST_PRINCIPAL: GuestPrincipal = Object.freeze({ kind: "guest" });

export function describePrincipal(principal: Principal): string {
  return principal.kind === "guest" ? "guest" : principal.username;
}
