/**
 * Purpose: Password rules for local accounts: the default policy, group policies, and checking a password.
 * Responsibilities: Validate stored policies (upgrading older formats), combine the policies that apply to a
 *                   user by taking the maximum of each field (a yes counts as 1), and list the rules a candidate
 *                   password breaks, including a minimum strength (zxcvbn score).
 * Public APIs: PasswordPolicyService, PasswordPolicy, EffectivePasswordPolicy, passwordPolicySchema,
 *              storedPolicySchema, DEFAULT_PASSWORD_POLICY, RECOMMENDED_PASSWORD_POLICY, strictestPolicy
 * Dependencies: zod, @mikro-orm/core, ../db/entities, ../system/system-state-store, ./password-rules,
 *               ./password-strength
 * Notes: Applies to local accounts only; IdP accounts follow the IdP's own policy. The default policy works
 *        like a group every user is in. A user's groups include inherited ones, so a policy on "Staff" also
 *        covers "Ops" if Ops inherits Staff. Passwords are checked when set or changed and at each sign-in
 *        (a password that no longer meets the policy must be changed before anything else).
 */
import type { EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { z } from "zod";
import { Group, GroupPasswordPolicy } from "../db/entities/index.js";
import { SystemStateKeys, SystemStateStore } from "../system/system-state-store.js";
import { checkPasswordRules } from "./password-rules.js";
import { PasswordStrength, STRENGTH_LABELS } from "./password-strength.js";


const count = z.number().int().min(0).max(32);

export const passwordPolicySchema = z
  .object({
    minLength: z.number().int().min(8).max(128),
    minUppercase: count,
    minLowercase: count,
    minDigits: count,
    minSymbols: count,
    /** Minimum zxcvbn score: 0 none, 1 weak, 2 fair, 3 strong, 4 very strong. */
    minStrength: z.number().int().min(0).max(4),
    disallowUsername: z.boolean(),
    /** Members must use two-factor sign-in (TOTP). */
    requireMfa: z.boolean(),
  })
  .strict();

export type PasswordPolicy = z.infer<typeof passwordPolicySchema>;

/** The format stored before per-class counts existed; read once and upgraded (true → at least 1). */
const legacyPolicySchema = z.object({
  minLength: z.number().int().min(8).max(128),
  requireUppercase: z.boolean(),
  requireLowercase: z.boolean(),
  requireDigit: z.boolean(),
  requireSymbol: z.boolean(),
  disallowUsername: z.boolean(),
}).strict().transform((old): PasswordPolicy => ({
  minLength: old.minLength,
  minUppercase: old.requireUppercase ? 1 : 0,
  minLowercase: old.requireLowercase ? 1 : 0,
  minDigits: old.requireDigit ? 1 : 0,
  minSymbols: old.requireSymbol ? 1 : 0,
  minStrength: 0,
  disallowUsername: old.disallowUsername,
  requireMfa: false,
}));

/** The counts format before strength and two-factor were added; both start off. */
const countsPolicySchema = passwordPolicySchema.omit({ minStrength: true, requireMfa: true }).strict()
  .transform((old): PasswordPolicy => ({ ...old, minStrength: 0, requireMfa: false }));

/** Reads a stored policy in the current format or an older one. */
export const storedPolicySchema = z.union([passwordPolicySchema, countsPolicySchema, legacyPolicySchema]);

export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = Object.freeze({
  minLength: 12,
  minUppercase: 0,
  minLowercase: 0,
  minDigits: 0,
  minSymbols: 0,
  minStrength: 2,
  disallowUsername: true,
  requireMfa: false,
});

/**
 * What setup proposes, following NIST SP 800-63B-4 (section 3.1.1.2): at least 15 characters for a password
 * used on its own, no composition rules (no required character classes), and new passwords checked against
 * common and easily guessed ones (here: a "Fair" strength rating, which rejects dictionary words, common
 * passwords and patterns) and against context words like the username. Up to 1024 characters are accepted,
 * well over NIST's minimum of 64, and passwords never expire.
 */
export const RECOMMENDED_PASSWORD_POLICY: PasswordPolicy = Object.freeze({
  minLength: 15,
  minUppercase: 0,
  minLowercase: 0,
  minDigits: 0,
  minSymbols: 0,
  minStrength: 2,
  disallowUsername: true,
  requireMfa: false,
});

/** The policy that applies to one user, and the groups whose policies raised any rule above the default. */
export interface EffectivePasswordPolicy {
  readonly policy: PasswordPolicy;
  readonly fromGroups: readonly string[];
}

/** The maximum of each field across the given policies; for yes/no fields, yes counts as 1. */
export function strictestPolicy(policies: readonly PasswordPolicy[]): PasswordPolicy {
  return policies.reduce((strictest, next) => ({
    minLength: Math.max(strictest.minLength, next.minLength),
    minUppercase: Math.max(strictest.minUppercase, next.minUppercase),
    minLowercase: Math.max(strictest.minLowercase, next.minLowercase),
    minDigits: Math.max(strictest.minDigits, next.minDigits),
    minSymbols: Math.max(strictest.minSymbols, next.minSymbols),
    minStrength: Math.max(strictest.minStrength, next.minStrength),
    disallowUsername: strictest.disallowUsername || next.disallowUsername,
    requireMfa: strictest.requireMfa || next.requireMfa,
  }));
}

/** Who the password belongs to: their name and username are easy guesses for the strength check. */
export interface PasswordOwner {
  readonly username: string;
  readonly displayName?: string;
}

const strength = new PasswordStrength();


export class PasswordPolicyService {
  public constructor(private readonly state: SystemStateStore = new SystemStateStore()) {}

  /** The default policy (applies to everyone). */
  public async load(em: EntityManager<AbstractSqlDriver>): Promise<PasswordPolicy> {
    return (await this.state.read(em, SystemStateKeys.passwordPolicy, storedPolicySchema)) ?? DEFAULT_PASSWORD_POLICY;
  }

  public async save(em: EntityManager<AbstractSqlDriver>, policy: PasswordPolicy): Promise<void> {
    await this.state.write(em, SystemStateKeys.passwordPolicy, passwordPolicySchema.parse(policy));
  }

  /** Group policies by group id. */
  public async groupPolicies(em: EntityManager<AbstractSqlDriver>): Promise<Map<string, PasswordPolicy>> {
    const rows = await em.find(GroupPasswordPolicy, {});
    return new Map(rows.map((row) => [row.group, storedPolicySchema.parse(row.policy)]));
  }

  /** The strictest of the default policy and the policies of `groups` (which should include inherited ones). */
  public async effective(em: EntityManager<AbstractSqlDriver>, groups: ReadonlySet<string>): Promise<EffectivePasswordPolicy> {
    const base = await this.load(em);
    const applicable = [...(await this.groupPolicies(em)).entries()].filter(([group]) => groups.has(group));
    const policy = strictestPolicy([base, ...applicable.map(([, groupPolicy]) => groupPolicy)]);
    const names = applicable.length === 0 ? [] : await em.find(Group, { id: { $in: applicable.map(([group]) => group) } });
    const fromGroups = applicable
      .filter(([, groupPolicy]) => JSON.stringify(strictestPolicy([base, groupPolicy])) !== JSON.stringify(base))
      .map(([group]) => names.find((entry) => entry.id === group)?.name ?? group)
      .sort();
    return { policy, fromGroups };
  }

  /** Human-readable rules the password breaks; empty when it's acceptable. */
  public static check(policy: PasswordPolicy, password: string, owner: PasswordOwner): string[] {
    const issues = checkPasswordRules(policy, password, owner.username).filter((rule) => !rule.met).map((rule) => rule.issue);
    if (policy.minStrength > 0 && issues.length === 0) {
      const result = strength.check(password, [owner.username, owner.displayName ?? ""]);
      if (result.score < policy.minStrength) {
        const needed = STRENGTH_LABELS[policy.minStrength] ?? "";
        const actual = STRENGTH_LABELS[result.score] ?? "";
        issues.push([`Choose a harder-to-guess password: it must rate at least "${needed}", and this one rates "${actual}".`, result.warning ?? "", ...result.suggestions].filter((part) => part !== "").join(" "));
      }
    }
    return issues;
  }
}
