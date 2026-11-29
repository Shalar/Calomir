/**
 * Purpose: Turns validated ID token (and userinfo) claims into the identity the dashboard stores.
 * Responsibilities: Read subject, username, display name, email (lowercased, with whether the provider
 *                   verified it) and groups with runtime validation;
 *                   invalid or oversized group claims become an empty list instead of a crash.
 * Public APIs: IdentityClaims, readIdentityClaims
 * Dependencies: zod
 * Notes: Claim names for username and groups come from the provider settings (e.g. "groups", "roles").
 */
import { z } from "zod";

export interface IdentityClaims {
  readonly subject: string;
  readonly username: string;
  readonly displayName: string;
  readonly email: string | undefined;
  /** True only if the provider sent email_verified: true (or "true", as some providers do). */
  readonly emailVerified: boolean;
  readonly groups: readonly string[];
}

const subjectSchema = z.string().min(1).max(255);
const optionalText = z.string().trim().min(1).max(256).optional().catch(undefined);
const groupsSchema = z.array(z.string().min(1).max(255)).max(500);

export function readIdentityClaims(claims: Readonly<Record<string, unknown>>, usernameClaim: string, groupsClaim: string): IdentityClaims {
  const subject = subjectSchema.parse(claims["sub"]);
  const preferred = optionalText.parse(claims[usernameClaim]);
  const name = optionalText.parse(claims["name"]);
  const email = z.email().max(320).optional().catch(undefined).parse(claims["email"])?.toLowerCase();
  const verified = claims["email_verified"];
  const groups = groupsSchema.safeParse(claims[groupsClaim]);
  return {
    subject,
    username: preferred ?? subject,
    displayName: name ?? preferred ?? subject,
    email,
    emailVerified: email !== undefined && (verified === true || verified === "true"),
    groups: groups.success ? [...new Set(groups.data)] : [],
  };
}
