/**
 * Purpose: Unit tests for PasswordPolicyService.check.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_PASSWORD_POLICY, PasswordPolicyService } from "../../src/auth/password-policy.js";

const strict = { ...DEFAULT_PASSWORD_POLICY, minLength: 8, requireUppercase: true, requireLowercase: true, requireDigit: true, requireSymbol: true };

describe("password policy", () => {
  it("accepts a long passphrase under the default policy", () => {
    expect(PasswordPolicyService.check(DEFAULT_PASSWORD_POLICY, "correct horse battery", "admin")).toEqual([]);
  });

  it("lists every broken rule", () => {
    expect(PasswordPolicyService.check(strict, "abc", "admin")).toEqual([
      "Use at least 8 characters.",
      "Include an uppercase letter.",
      "Include a digit.",
      "Include a symbol.",
    ]);
  });

  it("rejects passwords containing the username", () => {
    expect(PasswordPolicyService.check(DEFAULT_PASSWORD_POLICY, "my-Admin-password-123", "admin")).toContain("Don't include your username.");
  });

  it("counts characters as users see them", () => {
    expect(PasswordPolicyService.check({ ...DEFAULT_PASSWORD_POLICY, minLength: 8 }, "👨‍👩‍👧‍👦".repeat(7), "x")).toEqual(["Use at least 8 characters."]);
  });
});
