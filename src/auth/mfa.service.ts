/**
 * Purpose: TOTP second factor for local accounts.
 * Responsibilities: Start enrolment (encrypted secret + otpauth URI), confirm it with a code and issue
 *                   one-time recovery codes, verify codes at sign-in with replay protection, and disable.
 * Public APIs: MfaService, MfaEnrollment, MfaStatus
 * Dependencies: ./totp, ../db, ../secrets/secret-vault
 * Notes: Recovery codes are shown once and stored as SHA-256 hashes. IdP accounts use the IdP's own MFA.
 */
import { Inject, Injectable } from "@nestjs/common";
import { LockMode } from "@mikro-orm/core";
import { DatabaseHandle } from "../db/database-handle.js";
import { User, UserMfa } from "../db/entities/index.js";
import { ConflictError, InvalidInputError } from "../errors/app-errors.js";
import { SecretVault } from "../secrets/secret-vault.js";
import { hashRecoveryCode, newRecoveryCodes, newTotpSecret, otpauthUri, sameHash, totpSecretContext, verifyTotpCode } from "./totp.js";

export interface MfaEnrollment {
  readonly secret: string;
  readonly otpauthUri: string;
}

export interface MfaStatus {
  readonly enabled: boolean;
  readonly pending: boolean;
  readonly recoveryCodesLeft: number;
}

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
    const secret = newTotpSecret();
    await em.nativeDelete(UserMfa, { user: userId });
    await em.insert(UserMfa, { user: userId, secretCiphertext: this.vault.encrypt(secret, totpSecretContext(userId)), confirmedAt: null, recoveryCodeHashes: [], lastUsedStep: null });
    return { secret, otpauthUri: otpauthUri(user.username, secret) };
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
    const { codes, hashes } = newRecoveryCodes();
    await em.nativeUpdate(UserMfa, { user: userId }, { confirmedAt: new Date(), lastUsedStep: step, recoveryCodeHashes: hashes });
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
    return this.consumeRecoveryCode(userId, hashRecoveryCode(code));
  }

  /**
   * Removes one recovery code under a row lock, so two sign-ins racing with the same code can't both
   * succeed. Postgres and MariaDB lock the row (FOR UPDATE); SQLite runs transactions one at a time.
   */
  private async consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
    return this.database.fork().transactional(async (em) => {
      const locked = await em.findOne(UserMfa, { user: userId }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (locked?.confirmedAt == null) {
        return false;
      }
      const remaining = locked.recoveryCodeHashes.filter((stored) => !sameHash(stored, hash));
      if (remaining.length === locked.recoveryCodeHashes.length) {
        return false;
      }
      await em.nativeUpdate(UserMfa, { user: userId }, { recoveryCodeHashes: remaining });
      return true;
    });
  }

  public async disable(userId: string): Promise<void> {
    await this.database.fork().nativeDelete(UserMfa, { user: userId });
  }

  private async verifyTotp(mfa: UserMfa, code: string): Promise<number | undefined> {
    return verifyTotpCode(this.vault.decrypt(mfa.secretCiphertext, totpSecretContext(mfa.user)), code, mfa.lastUsedStep);
  }
}
