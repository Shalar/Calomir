/**
 * Purpose: Unit tests for password policies.
 * Responsibilities: Rule checks with per-class counts, Unicode-aware length, the username rule, combining
 *                   policies (maximum of each field), minimum strength, and reading older stored formats.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_PASSWORD_POLICY, PasswordPolicyService, passwordPolicySchema, storedPolicySchema, strictestPolicy } from "../../src/auth/password-policy.js";

const strict = { ...DEFAULT_PASSWORD_POLICY, minLength: 8, minUppercase: 2, minLowercase: 1, minDigits: 3, minSymbols: 1, minStrength: 0 };

describe("password policy", () => {
  it("accepts a long passphrase under the default policy", () => {
    expect(PasswordPolicyService.check(DEFAULT_PASSWORD_POLICY, "correct horse battery", { username: "admin" })).toEqual([]);
  });

  it("lists every broken rule with the required counts", () => {
    expect(PasswordPolicyService.check(strict, "abC1", { username: "admin" })).toEqual([
      "Use at least 8 characters.",
      "Include at least 2 uppercase letters.",
      "Include at least 3 digits.",
      "Include at least 1 symbol (anything that isn't a letter or digit, spaces included).",
    ]);
  });

  it("accepts a password that meets every count", () => {
    expect(PasswordPolicyService.check(strict, "ABc123 long", { username: "admin" })).toEqual([]);
  });

  it("rejects passwords containing the username", () => {
    expect(PasswordPolicyService.check(DEFAULT_PASSWORD_POLICY, "my-Admin-password-123", { username: "admin" })).toContain("Don't include your username.");
  });

  it("counts characters as users see them", () => {
    expect(PasswordPolicyService.check({ ...DEFAULT_PASSWORD_POLICY, minLength: 8, minStrength: 0 }, "👨‍👩‍👧‍👦".repeat(7), { username: "x" })).toEqual(["Use at least 8 characters."]);
  });

  it("combines policies by taking the strictest value of each rule", () => {
    const admins = { ...DEFAULT_PASSWORD_POLICY, minLength: 16, minSymbols: 1, disallowUsername: false };
    const ops = { ...DEFAULT_PASSWORD_POLICY, minLength: 10, minDigits: 2, disallowUsername: false };
    expect(strictestPolicy([{ ...DEFAULT_PASSWORD_POLICY, disallowUsername: false }, admins, { ...ops, minStrength: 3, requireMfa: true }])).toEqual({
      minLength: 16, minUppercase: 0, minLowercase: 0, minDigits: 2, minSymbols: 1, minStrength: 3, disallowUsername: false, requireMfa: true,
    });
    expect(strictestPolicy([admins, DEFAULT_PASSWORD_POLICY]).disallowUsername).toBe(true);
    expect(strictestPolicy([admins, DEFAULT_PASSWORD_POLICY]).requireMfa).toBe(false);
  });

  it("refuses counts outside the allowed range", () => {
    expect(passwordPolicySchema.safeParse({ ...DEFAULT_PASSWORD_POLICY, minDigits: 40 }).success).toBe(false);
    expect(passwordPolicySchema.safeParse({ ...DEFAULT_PASSWORD_POLICY, minLength: 4 }).success).toBe(false);
  });

  it("upgrades a policy stored in the old yes/no format", () => {
    const old = { minLength: 14, requireUppercase: true, requireLowercase: false, requireDigit: true, requireSymbol: false, disallowUsername: true };
    expect(storedPolicySchema.parse(old)).toEqual({ minLength: 14, minUppercase: 1, minLowercase: 0, minDigits: 1, minSymbols: 0, minStrength: 0, disallowUsername: true, requireMfa: false });
  });

  it("upgrades a policy stored before strength and two-factor existed", () => {
    const counts = { minLength: 14, minUppercase: 1, minLowercase: 0, minDigits: 1, minSymbols: 2, disallowUsername: true };
    expect(storedPolicySchema.parse(counts)).toEqual({ ...counts, minStrength: 0, requireMfa: false });
  });

  it("requires a minimum strength, using the owner's details as easy guesses", () => {
    const policy = { ...DEFAULT_PASSWORD_POLICY, minLength: 8, minStrength: 3, disallowUsername: false };
    const [issue] = PasswordPolicyService.check(policy, "password1234", { username: "dana" });
    expect(issue).toMatch(/^Choose a harder-to-guess password: it must rate at least "Strong", and this one rates "(Very weak|Weak)"\./);
    expect(PasswordPolicyService.check(policy, "staple horse battery", { username: "dana" })).toEqual([]);
    expect(PasswordPolicyService.check(policy, "danawinterbourne", { username: "dana", displayName: "Dana Winterbourne" })).toHaveLength(1);
  });
});
