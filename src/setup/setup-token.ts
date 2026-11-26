/**
 * Purpose: The one-time token that unlocks setup routes.
 * Responsibilities: Generate a random token at boot and compare candidates in constant time.
 * Public APIs: SetupToken
 * Dependencies: node:crypto
 * Notes: Held only in memory and printed to the container logs, so only someone who can read the logs
 *        can run setup. A restart before setup completes prints a new one.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export class SetupToken {
  private readonly digest: Buffer;

  private constructor(public readonly value: string) {
    this.digest = SetupToken.hash(value);
  }

  public static generate(): SetupToken {
    return new SetupToken(randomBytes(24).toString("base64url"));
  }

  /** For tests: a token with a known value. */
  public static fromValue(value: string): SetupToken {
    return new SetupToken(value);
  }

  public matches(candidate: string | undefined): boolean {
    if (candidate === undefined || candidate.length === 0 || candidate.length > 256) {
      return false;
    }
    return timingSafeEqual(this.digest, SetupToken.hash(candidate));
  }

  private static hash(value: string): Buffer {
    return createHash("sha256").update(value, "utf8").digest();
  }
}
