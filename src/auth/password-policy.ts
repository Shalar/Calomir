/**
 * Purpose: The password rules for local accounts, stored in the database and editable by admins.
 * Responsibilities: Validate the stored policy, and list the rules a candidate password breaks.
 * Public APIs: PasswordPolicyService, PasswordPolicy, passwordPolicySchema, DEFAULT_PASSWORD_POLICY
 * Dependencies: zod, @mikro-orm/core, ../system/system-state-store
 * Notes: Applies to local accounts only; IdP accounts follow the IdP's own policy.
 */
import type { EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { z } from "zod";
import { SystemStateKeys, SystemStateStore } from "../system/system-state-store.js";

export const MAX_PASSWORD_LENGTH = 256;

export const passwordPolicySchema = z
  .object({
    minLength: z.number().int().min(8).max(128),
    requireUppercase: z.boolean(),
    requireLowercase: z.boolean(),
    requireDigit: z.boolean(),
    requireSymbol: z.boolean(),
    disallowUsername: z.boolean(),
  })
  .strict();

export type PasswordPolicy = z.infer<typeof passwordPolicySchema>;

export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = Object.freeze({
  minLength: 12,
  requireUppercase: false,
  requireLowercase: false,
  requireDigit: false,
  requireSymbol: false,
  disallowUsername: true,
});

export class PasswordPolicyService {
  public constructor(private readonly state: SystemStateStore = new SystemStateStore()) {}

  public async load(em: EntityManager<AbstractSqlDriver>): Promise<PasswordPolicy> {
    return (await this.state.read(em, SystemStateKeys.passwordPolicy, passwordPolicySchema)) ?? DEFAULT_PASSWORD_POLICY;
  }

  public async save(em: EntityManager<AbstractSqlDriver>, policy: PasswordPolicy): Promise<void> {
    await this.state.write(em, SystemStateKeys.passwordPolicy, passwordPolicySchema.parse(policy));
  }

  /** Human-readable rules the password breaks; empty when it's acceptable. */
  public static check(policy: PasswordPolicy, password: string, username: string): string[] {
    const issues: string[] = [];
    const length = Array.from(new Intl.Segmenter().segment(password)).length;
    if (length < policy.minLength) {
      issues.push(`Use at least ${String(policy.minLength)} characters.`);
    }
    if (length > MAX_PASSWORD_LENGTH) {
      issues.push(`Use at most ${String(MAX_PASSWORD_LENGTH)} characters.`);
    }
    if (policy.requireUppercase && !/\p{Lu}/u.test(password)) {
      issues.push("Include an uppercase letter.");
    }
    if (policy.requireLowercase && !/\p{Ll}/u.test(password)) {
      issues.push("Include a lowercase letter.");
    }
    if (policy.requireDigit && !/\p{Nd}/u.test(password)) {
      issues.push("Include a digit.");
    }
    if (policy.requireSymbol && !/[^\p{L}\p{Nd}]/u.test(password)) {
      issues.push("Include a symbol.");
    }
    if (policy.disallowUsername && username.length > 0 && password.toLowerCase().includes(username.toLowerCase())) {
      issues.push("Don't include your username.");
    }
    return issues;
  }
}
