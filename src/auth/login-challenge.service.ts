/**
 * Purpose: Short-lived, single-use tokens that stand for "this user is part-way through signing in".
 * Responsibilities: Issue a challenge (MFA step after a correct password, or a host-issued recovery link),
 *                   look it up, count failed attempts, and consume it.
 * Public APIs: LoginChallengeService, CHALLENGE_LIMITS
 * Dependencies: node:crypto, ../db
 * Notes: Only the SHA-256 of a challenge token is stored.
 */
import { createHash, randomBytes } from "node:crypto";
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

  public async recordFailure(token: string): Promise<void> {
    const em = this.database.fork();
    const id = LoginChallengeService.hash(token);
    const challenge = await em.findOne(LoginChallenge, { id });
    if (challenge !== null) {
      await em.nativeUpdate(LoginChallenge, { id }, { attempts: challenge.attempts + 1 });
    }
  }

  /** Deletes the challenge; returns false if another request consumed it first. */
  public async consume(token: string): Promise<boolean> {
    return (await this.database.fork().nativeDelete(LoginChallenge, { id: LoginChallengeService.hash(token) })) === 1;
  }

  private static hash(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }
}
