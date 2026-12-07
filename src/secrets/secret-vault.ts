/**
 * Purpose: Encrypts secrets at rest (widget secrets and own sources, OIDC client secrets, refresh and ID tokens, sign-in
 *          state, TOTP secrets, the SMTP password, email-change payloads).
 * Responsibilities: AES-256-GCM with a random 96-bit IV per value; create the 32-byte master key once
 *                   on the data volume (mode 0600) and load it on later starts.
 * Public APIs: SecretVault, SecretDecryptionError
 * Dependencies: node:crypto, node:fs, ../config/data-paths
 * Notes: Ciphertext format is "v1.<iv>.<tag>.<data>" in base64url. An optional context string is bound as
 *        additional authenticated data, so a ciphertext copied into another column fails to decrypt.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { DataPaths } from "../config/data-paths.js";

export class SecretDecryptionError extends Error {
  public constructor() {
    super("A stored secret could not be decrypted. The master key may have changed.");
    this.name = "SecretDecryptionError";
  }
}

export class SecretVault {
  private constructor(private readonly key: Buffer) {}

  public static openOrCreate(paths: DataPaths): SecretVault {
    const file = paths.masterKeyFile;
    if (!existsSync(file)) {
      writeFileSync(file, randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
    }
    const key = Buffer.from(readFileSync(file, "utf8").trim(), "base64");
    if (key.length !== 32) {
      throw new Error(`${file} must contain a base64-encoded 32-byte key.`);
    }
    return new SecretVault(key);
  }

  /** For tests. */
  public static withKey(key: Buffer): SecretVault {
    return new SecretVault(key);
  }

  /**
   * A keyed hash of `text` for `purpose` (e.g. pseudonyms): stable for this instance and meaningless without its key.
   * The key is derived from the master key per purpose, so it's never the encryption key itself.
   */
  public keyedHash(purpose: string, text: string): Buffer {
    const derived = Buffer.from(hkdfSync("sha256", this.key, Buffer.alloc(0), `calomir:${purpose}`, 32));
    return createHmac("sha256", derived).update(text, "utf8").digest();
  }

  public encrypt(plaintext: string, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv, { authTagLength: 16 });
    cipher.setAAD(Buffer.from(context, "utf8"));
    const data = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
  }

  public decrypt(ciphertext: string, context: string): string {
    const [version, iv, tag, data] = ciphertext.split(".");
    if (version !== "v1" || iv === undefined || tag === undefined || data === undefined) {
      throw new SecretDecryptionError();
    }
    try {
      // A full 16-byte tag only: GCM would otherwise accept a shortened one, which is easier to forge.
      const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    } catch {
      throw new SecretDecryptionError();
    }
  }
}
