/**
 * Purpose: Creates, looks up, extends and revokes server-side sessions.
 * Responsibilities: Issue random session tokens, store only their SHA-256, slide expiry on use, and
 *                   cap total session age.
 * Public APIs: SessionService, ActiveSession, SESSION_LIFETIME
 * Dependencies: node:crypto, @nestjs/common, ../db
 * Notes: The raw token never touches the database or logs.
 */
import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Session, User } from "../db/entities/index.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export const SESSION_LIFETIME = {
  /** A session expires after this long without use. */
  idleMs: 14 * DAY_MS,
  /** No session lives longer than this, however often it's used. */
  absoluteMs: 90 * DAY_MS,
  /** lastSeenAt/expiresAt are written at most this often per session. */
  touchIntervalMs: 60 * 60 * 1000,
} as const;

export interface ActiveSession {
  readonly sessionId: string;
  readonly user: User;
}

export interface SessionClientInfo {
  readonly ipAddress: string | undefined;
  readonly userAgent: string | undefined;
}

@Injectable()
export class SessionService {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public static hashToken(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }

  /** Creates a session and returns the raw token for the cookie. */
  public async create(userId: string, client: SessionClientInfo): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    await this.database.fork().insert(Session, {
      id: SessionService.hashToken(token),
      user: userId,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + SESSION_LIFETIME.idleMs),
      ipAddress: client.ipAddress?.slice(0, 64) ?? null,
      userAgent: client.userAgent?.slice(0, 512) ?? null,
    });
    return token;
  }

  /** The live session for a token, or undefined if it's unknown, expired or its user is disabled. */
  public async resolve(token: string): Promise<ActiveSession | undefined> {
    const em = this.database.fork();
    const id = SessionService.hashToken(token);
    const session = await em.findOne(Session, { id });
    if (session === null) {
      return undefined;
    }
    const now = Date.now();
    const absoluteEnd = session.createdAt.getTime() + SESSION_LIFETIME.absoluteMs;
    if (session.expiresAt.getTime() <= now || absoluteEnd <= now) {
      await em.nativeDelete(Session, { id });
      return undefined;
    }
    const user = await em.findOne(User, { id: session.user });
    if (user === null || user.disabled) {
      await em.nativeDelete(Session, { id });
      return undefined;
    }
    if (now - session.lastSeenAt.getTime() > SESSION_LIFETIME.touchIntervalMs) {
      const expiresAt = Math.min(now + SESSION_LIFETIME.idleMs, absoluteEnd);
      await em.nativeUpdate(Session, { id }, { lastSeenAt: new Date(now), expiresAt: new Date(expiresAt) });
    }
    return { sessionId: id, user };
  }

  public async revoke(sessionId: string): Promise<void> {
    await this.database.fork().nativeDelete(Session, { id: sessionId });
  }

  public async revokeAllFor(userId: string): Promise<void> {
    await this.database.fork().nativeDelete(Session, { user: userId });
  }

  public async purgeExpired(): Promise<number> {
    return this.database.fork().nativeDelete(Session, { expiresAt: { $lte: new Date() } });
  }
}
