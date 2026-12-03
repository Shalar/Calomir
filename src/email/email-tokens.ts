/**
 * Purpose: Single-use links sent by email (confirm an address, change it, reset a password).
 * Responsibilities: Issue a random token for a user and purpose (storing only its hash, replacing older ones for the
 *                   same purpose), and redeem it once before it expires.
 * Public APIs: EmailTokenService, TOKEN_LIFETIMES, hashEmailToken
 * Dependencies: @nestjs/common, node:crypto, ../db, ../errors/app-errors
 * Notes: An unknown, used or expired token all give the same message, so a link says nothing about why it failed.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { EmailToken } from "../db/entities/index.js";
import type { EmailTokenPurpose } from "../db/entities/email-token.entity.js";
import { VerificationFailedError } from "../errors/app-errors.js";

export { hash as hashEmailToken };

export const TOKEN_LIFETIMES: Readonly<Record<EmailTokenPurpose, number>> = {
  verify: 24 * 3_600_000,
  change: 24 * 3_600_000,
  reset: 3_600_000,
  link: 30 * 60_000,
};

const hash = (token: string): string => createHash("sha256").update(token, "utf8").digest("hex");

@Injectable()
export class EmailTokenService {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  /** A new token; earlier unused ones for this user and purpose stop working. */
  public async issue(userId: string, purpose: EmailTokenPurpose, email: string, extra: { readonly bindingHash?: string; readonly payloadCiphertext?: string } = {}): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    const em = this.database.fork();
    await em.nativeDelete(EmailToken, { user: userId, purpose });
    const now = new Date();
    await em.insert(EmailToken, { id: randomUUID(), tokenHash: hash(token), user: userId, purpose, email,
      bindingHash: extra.bindingHash ?? null, payloadCiphertext: extra.payloadCiphertext ?? null, expiresAt: new Date(now.getTime() + TOKEN_LIFETIMES[purpose]), usedAt: null, createdAt: now });
    return token;
  }

  /** A token's row if it's still usable (not used, not expired), without using it up. */
  public async peek(token: string, purpose: EmailTokenPurpose): Promise<EmailToken | null> {
    return this.database.fork().findOne(EmailToken, { tokenHash: hash(token), purpose, usedAt: null, expiresAt: { $gt: new Date() } });
  }

  /** Uses up the still-usable `link` token tied to a browser (by its binding hash), returning it. */
  public async takeByBinding(bindingHash: string): Promise<EmailToken | null> {
    const em = this.database.fork();
    const now = new Date();
    const row = await em.findOne(EmailToken, { bindingHash, purpose: "link", usedAt: null, expiresAt: { $gt: now } });
    if (row === null || (await em.nativeUpdate(EmailToken, { id: row.id, usedAt: null }, { usedAt: now })) === 0) {
      return null;
    }
    return row;
  }

  /** Marks the token used and returns its user and address, or refuses (unknown, used, expired or other purpose). */
  public async redeem(token: string, purpose: EmailTokenPurpose): Promise<{ readonly userId: string; readonly email: string }> {
    const em = this.database.fork();
    const now = new Date();
    // One conditional UPDATE, so a link can't be used twice even by two requests at once.
    const claimed = await em.nativeUpdate(EmailToken, { tokenHash: hash(token), purpose, usedAt: null, expiresAt: { $gt: now } }, { usedAt: now });
    const row = claimed === 0 ? null : await em.findOne(EmailToken, { tokenHash: hash(token) });
    if (row === null) {
      throw new VerificationFailedError("This link is invalid or has expired. Ask for a new one.");
    }
    return { userId: row.user, email: row.email };
  }
}
