/**
 * Purpose: TOTP second factor for local accounts.
 * Responsibilities: Start enrolment (encrypted secret + otpauth URI), confirm it with a code and issue
 *                   one-time recovery codes, verify codes at sign-in with replay protection, and disable.
 * Public APIs: MfaService, MfaEnrollment, MfaStatus
 * Dependencies: otplib, node:crypto, ../db, ../secrets/secret-vault
 * Notes: Recovery codes are shown once and stored as SHA-256 hashes. IdP accounts use the IdP's own MFA.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { generateSecret, generateURI, verify } from "otplib";
import { DatabaseHandle } from "../db/database-handle.js";
import { User, UserMfa } from "../db/entities/index.js";
import { ConflictError, InvalidInputError } from "../errors/app-errors.js";
import { SecretVault } from "../secrets/secret-vault.js";

export interface MfaEnrollment {
  readonly secret: string;
  readonly otpauthUri: string;
}

export interface MfaStatus {
  readonly enabled: boolean;
  readonly pending: boolean;
  readonly recoveryCodesLeft: number;
}

const RECOVERY_CODE_COUNT = 8;

@Injectable()
export class MfaService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  public async status(userId: string): Promise<MfaStatus> {
    const mfa = await this.database.fork().findOne(UserMfa, { user: userId });
    return {
      enabled: mfa?.confirmedAt != null,
      pending: mfa !== null && mfa.confirmedAt == null,
      recoveryCodesLeft: mfa?.recoveryCodeHashes.length ?? 0,
    };
  }

  public async isEnabled(userId: string): Promise<boolean> {
    return (await this.status(userId)).enabled;
  }

  public async beginEnrollment(userId: string): Promise<MfaEnrollment> {
    const em = this.database.fork();
    const user = await em.findOneOrFail(User, { id: userId });
    if (user.source !== "local") {
      throw new ConflictError("Accounts from an identity provider use that provider's MFA.");
    }
    if (await this.isEnabled(userId)) {
      throw new ConflictError("MFA is already on. Turn it off first to enrol a new device.");
    }
    const secret = generateSecret();
    await em.nativeDelete(UserMfa, { user: userId });
    await em.insert(UserMfa, { user: userId, secretCiphertext: this.vault.encrypt(secret, MfaService.context(userId)), confirmedAt: null, recoveryCodeHashes: [], lastUsedStep: null });
    return { secret, otpauthUri: generateURI({ issuer: "Calomir", label: user.username, secret }) };
  }

  /** Confirms enrolment with a current code and returns the recovery codes (shown once). */
  public async confirm(userId: string, code: string): Promise<string[]> {
    const em = this.database.fork();
    const mfa = await em.findOne(UserMfa, { user: userId });
    if (mfa === null || mfa.confirmedAt != null) {
      throw new ConflictError("There is no MFA enrolment waiting for confirmation.");
    }
    const step = await this.verifyTotp(mfa, code);
    if (step === undefined) {
      throw new InvalidInputError("That code isn't right. Check the time on your device and try again.");
    }
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => MfaService.formatRecoveryCode(randomBytes(5).toString("hex")));
    await em.nativeUpdate(UserMfa, { user: userId }, { confirmedAt: new Date(), lastUsedStep: step, recoveryCodeHashes: codes.map((value) => MfaService.hashRecoveryCode(value)) });
    return codes;
  }

  /** Checks a TOTP code or an unused recovery code; consumes it on success. */
  public async verifyForSignIn(userId: string, code: string): Promise<boolean> {
    const em = this.database.fork();
    const mfa = await em.findOne(UserMfa, { user: userId });
    if (mfa?.confirmedAt == null) {
      return false;
    }
    const step = await this.verifyTotp(mfa, code);
    if (step !== undefined) {
      // The step condition makes a concurrent replay of the same code lose the race.
      const updated = await em.nativeUpdate(UserMfa, { user: userId, $or: [{ lastUsedStep: null }, { lastUsedStep: { $lt: step } }] }, { lastUsedStep: step });
      return updated === 1;
    }
    const hash = MfaService.hashRecoveryCode(code);
    const remaining = mfa.recoveryCodeHashes.filter((stored) => !MfaService.sameHash(stored, hash));
    if (remaining.length === mfa.recoveryCodeHashes.length) {
      return false;
    }
    await em.nativeUpdate(UserMfa, { user: userId }, { recoveryCodeHashes: remaining });
    return true;
  }

  public async disable(userId: string): Promise<void> {
    await this.database.fork().nativeDelete(UserMfa, { user: userId });
  }

  private async verifyTotp(mfa: UserMfa, code: string): Promise<number | undefined> {
    const token = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(token)) {
      return undefined;
    }
    const secret = this.vault.decrypt(mfa.secretCiphertext, MfaService.context(mfa.user));
    const result = await verify({
      secret,
      token,
      epochTolerance: 30,
      ...(mfa.lastUsedStep == null ? {} : { afterTimeStep: mfa.lastUsedStep }),
    });
    return result.valid && "timeStep" in result ? result.timeStep : undefined;
  }

  private static context(userId: string): string {
    return `user:${userId}:totp-secret`;
  }

  private static formatRecoveryCode(hex: string): string {
    return `${hex.slice(0, 5)}-${hex.slice(5)}`;
  }

  private static hashRecoveryCode(code: string): string {
    return createHash("sha256").update(code.trim().toLowerCase(), "utf8").digest("hex");
  }

  private static sameHash(a: string, b: string): boolean {
    return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  }
}
