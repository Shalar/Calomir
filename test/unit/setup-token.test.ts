/**
 * Purpose: Unit tests for SetupToken.
 */
import { describe, expect, it } from "vitest";
import { SetupToken } from "../../src/setup/setup-token.js";

describe("setup token", () => {
  it("is random and long enough", () => {
    const a = SetupToken.generate();
    const b = SetupToken.generate();
    expect(a.value).not.toBe(b.value);
    expect(a.value.length).toBeGreaterThanOrEqual(32);
  });

  it("matches only the exact value", () => {
    const token = SetupToken.fromValue("abc123");
    expect(token.matches("abc123")).toBe(true);
    expect(token.matches("abc124")).toBe(false);
    expect(token.matches("")).toBe(false);
    expect(token.matches(undefined)).toBe(false);
  });
});
