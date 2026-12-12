/**
 * Purpose: Short-lived, single-use tokens that stand for "this user is part-way through signing in".
 * Responsibilities: Issue a challenge (MFA step after a correct password, or a host-issued recovery link),
 *                   look it up, take one of its limited attempts, and consume it.
 * Public APIs: LoginChallengeService, CHALLENGE_LIMITS
 * Dependencies: node:crypto, @mikro-orm/core (raw), ../db
 * Notes: Only the SHA-256 of a challenge token is stored. An attempt is taken with one conditional UPDATE
 *        (attempts = attempts + 1 WHERE attempts < max) before the code is checked, so parallel guesses can't
 *        get past the limit by all reading the same count.
 */
import { createHash, randomBytes } from "node:crypto";
import { raw } from "@mikro-orm/core";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { LoginChallenge, type ChallengeKind } from "../db/entities/login-challenge.entity.js";

export const CHALLENGE_LIMITS = {
  mfaLifetimeMs: 5 * 60 * 1000,
  recoveryLifetimeMs: 15 * 60 * 1000,
  maxAttempts: 5,
} as const;

@Injectable()
export class LoginChallengeService {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async issue(kind: ChallengeKind, userId: string, lifetimeMs: number): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    const em = this.database.fork();
    await em.nativeDelete(LoginChallenge, { expiresAt: { $lte: new Date() } });
    await em.insert(LoginChallenge, { id: LoginChallengeService.hash(token), kind, user: userId, attempts: 0, expiresAt: new Date(Date.now() + lifetimeMs) });
    return token;
  }

  /** The user the live challenge belongs to, or undefined if it's unknown, expired or used up. */
  public async peek(kind: ChallengeKind, token: string): Promise<string | undefined> {
    const challenge = await this.database.fork().findOne(LoginChallenge, { id: LoginChallengeService.hash(token), kind });
    if (challenge === null || challenge.expiresAt.getTime() <= Date.now() || challenge.attempts >= CHALLENGE_LIMITS.maxAttempts) {
      return undefined;
    }
    return challenge.user;
  }

  /**
   * Takes one attempt at a live challenge, before its code is checked: the user it belongs to, or undefined if it's
   * unknown, expired or out of attempts. A right code then consumes the challenge; a wrong one has already been counted.
   */
  public async takeAttempt(kind: ChallengeKind, token: string): Promise<string | undefined> {
    const em = this.database.fork();
    const id = LoginChallengeService.hash(token);
    const taken = await em.nativeUpdate(
      LoginChallenge,
      { id, kind, attempts: { $lt: CHALLENGE_LIMITS.maxAttempts }, expiresAt: { $gt: new Date() } },
      { attempts: raw<number>("attempts + 1") },
    );
    if (taken !== 1) {
      return undefined;
    }
    return (await em.findOne(LoginChallenge, { id }))?.user;
  }

  /** Deletes the challenge; returns false if another request consumed it first. */
  public async consume(token: string): Promise<boolean> {
    return (await this.database.fork().nativeDelete(LoginChallenge, { id: LoginChallengeService.hash(token) })) === 1;
  }

  private static hash(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }
}
