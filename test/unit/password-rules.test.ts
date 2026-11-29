/**
 * Purpose: Unit tests for the shared password rules behind the live checklist and the server check.
 * Responsibilities: Which rules apply, whether each is met, and their wording.
 */
import { describe, expect, it } from "vitest";
import { checkPasswordRules } from "../../src/auth/password-rules.js";

const rules = { minLength: 12, minUppercase: 1, minLowercase: 0, minDigits: 2, minSymbols: 0, disallowUsername: true };

describe("password rules", () => {
  it("lists only the rules that apply, in order", () => {
    expect(checkPasswordRules(rules, "", "dana").map((rule) => rule.requirement)).toEqual([
      "At least 12 characters", "At least 1 uppercase letter", "At least 2 digits", "Doesn't contain the username",
    ]);
  });

  it("reports which rules a password meets as it grows", () => {
    const met = (password: string): boolean[] => checkPasswordRules(rules, password, "dana").map((rule) => rule.met);
    expect(met("dana")).toEqual([false, false, false, false]);
    expect(met("Kettle orbit 4")).toEqual([true, true, false, true]);
    expect(met("Kettle orbit 42")).toEqual([true, true, true, true]);
  });

  it("adds a too-long rule only when the password is too long", () => {
    expect(checkPasswordRules(rules, "x".repeat(300), "dana").some((rule) => rule.id === "maxLength" && !rule.met)).toBe(true);
  });
});
