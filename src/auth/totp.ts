/**
 * Purpose: TOTP and recovery-code primitives shared by account MFA and first-run setup.
 * Responsibilities: Make secrets and otpauth URIs, verify a 6-digit code (with a replay floor), make
 *                   recovery codes and their stored hashes, and compare hashes in constant time.
 * Public APIs: newTotpSecret, otpauthUri, verifyTotpCode, newRecoveryCodes, hashRecoveryCode, sameHash
 * Dependencies: otplib, node:crypto
 * Notes: Pure functions with no storage; MfaService and SetupFlow decide where secrets live.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { generateSecret, generateURI, verify } from "otplib";

const RECOVERY_CODE_COUNT = 8;

export function newTotpSecret(): string {
  return generateSecret();
}

export function otpauthUri(username: string, secret: string): string {
  return generateURI({ issuer: "Calomir", label: username, secret });
}

/** The time step of a valid code, or undefined. Codes at or before `afterStep` are refused (replays). */
export async function verifyTotpCode(secret: string, code: string, afterStep: number | null | undefined): Promise<number | undefined> {
  const token = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(token)) {
    return undefined;
  }
  const result = await verify({ secret, token, epochTolerance: 30, ...(afterStep == null ? {} : { afterTimeStep: afterStep }) });
  return result.valid && "timeStep" in result ? result.timeStep : undefined;
}

/** Fresh recovery codes to show once, and the hashes to store. */
export function newRecoveryCodes(): { readonly codes: string[]; readonly hashes: string[] } {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const hex = randomBytes(5).toString("hex");
    return `${hex.slice(0, 5)}-${hex.slice(5)}`;
  });
  return { codes, hashes: codes.map((code) => hashRecoveryCode(code)) };
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(code.trim().toLowerCase(), "utf8").digest("hex");
}

export function sameHash(a: string, b: string): boolean {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** The vault context for a user's TOTP secret, so a ciphertext can't be moved to another user. */
export function totpSecretContext(userId: string): string {
  return `user:${userId}:totp-secret`;
}
