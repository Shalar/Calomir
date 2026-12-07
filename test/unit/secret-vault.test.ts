/**
 * Purpose: Unit tests for SecretVault.
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SecretDecryptionError, SecretVault } from "../../src/secrets/secret-vault.js";

describe("secret vault", () => {
  const vault = SecretVault.withKey(randomBytes(32));

  it("round-trips and never repeats ciphertext", () => {
    const a = vault.encrypt("api-key-123", "provider:x");
    const b = vault.encrypt("api-key-123", "provider:x");
    expect(a).not.toBe(b);
    expect(a).not.toContain("api-key-123");
    expect(vault.decrypt(a, "provider:x")).toBe("api-key-123");
  });

  it("refuses a ciphertext used under another context or key", () => {
    const sealed = vault.encrypt("secret", "provider:x");
    expect(() => vault.decrypt(sealed, "provider:y")).toThrow(SecretDecryptionError);
    expect(() => SecretVault.withKey(randomBytes(32)).decrypt(sealed, "provider:x")).toThrow(SecretDecryptionError);
  });

  it("refuses a ciphertext whose tag was shortened", () => {
    const [version, iv, tag = "", data] = vault.encrypt("secret", "provider:x").split(".");
    const short = Buffer.from(tag, "base64url").subarray(0, 4).toString("base64url");
    expect(() => vault.decrypt([version, iv, short, data].join("."), "provider:x")).toThrow(SecretDecryptionError);
  });
});
