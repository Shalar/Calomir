/**
 * Purpose: Unit tests for the email rule shared by the server schema and the setup wizard.
 * Responsibilities: Typical good and bad addresses, and that the browser check and the server schema agree.
 * Dependencies: vitest, src/auth/email-pattern, src/auth/email-address
 */
import { describe, expect, it } from "vitest";
import { emailAddressSchema } from "../../src/auth/email-address.js";
import { isEmailAddress } from "../../src/auth/email-pattern.js";

const GOOD = ["a@example.com", "first.last+tag@sub.example.co.uk", "o'brien@example.ie", " Mixed@Example.COM "];
const BAD = ["", "plain", "a@b", "a@b.c", "@example.com", "a@@example.com", "a b@example.com", "a..b@example.com", ".a@example.com", "a@-example.com", "a@example..com", `${"x".repeat(320)}@example.com`];

describe("email addresses", () => {
  it.each(GOOD)("accepts %j in the browser and on the server", (value) => {
    expect(isEmailAddress(value)).toBe(true);
    expect(emailAddressSchema.safeParse(value).success).toBe(true);
  });

  it.each(BAD)("refuses %j in the browser and on the server", (value) => {
    expect(isEmailAddress(value)).toBe(false);
    expect(emailAddressSchema.safeParse(value).success).toBe(false);
  });

  it("stores addresses trimmed and lowercased", () => {
    expect(emailAddressSchema.parse(" Mixed@Example.COM ")).toBe("mixed@example.com");
  });
});
