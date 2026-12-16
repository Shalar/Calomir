/**
 * Purpose: Creates, looks up, extends and revokes server-side sessions.
 * Responsibilities: Issue random session tokens, store only their SHA-256, slide expiry on use, cap total
 *                   age (shorter for recovery sessions), and keep OIDC state (provider, encrypted refresh
 *                   token, IdP session id and subject, last revalidation).
 * Public APIs: SessionService, ActiveSession, SessionOptions
 * Dependencies: node:crypto, @nestjs/common, ../db, ../secrets/secret-vault, ../events/change-feed,
 *               ../config/session-lifetime (the lifetimes, overridable by environment variables)
 * Notes: Revoking signals the change feed so open event streams notice the sign-out at once.
 *        The raw token never touches the database or logs. Refresh tokens are encrypted with the
 *        session id as context, so they can't be replayed from another row.
 */
import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Session, User } from "../db/entities/index.js";
import { ChangeFeed } from "../events/change-feed.js";
import type { SessionMethod } from "../db/entities/session.entity.js";
import { SecretVault } from "../secrets/secret-vault.js";
import { SESSION_LIFETIME, type SessionLifetime } from "../config/session-lifetime.js";

export interface ActiveSession {
  readonly sessionId: string;
  readonly user: User;
  readonly session: Session;
}

export interface SessionClientInfo {
  readonly ipAddress: string | undefined;
  readonly userAgent: string | undefined;
}

export interface SessionOptions {
  readonly method: SessionMethod;
  readonly oidc?: {
    readonly providerId: string;
    readonly subject: string;
    readonly idpSessionId: string | undefined;
    readonly refreshToken: string | undefined;
    readonly idToken?: string | undefined;
  };
}

@Injectable()
export class SessionService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(ChangeFeed) private readonly feed: ChangeFeed,
    @Inject(SESSION_LIFETIME) private readonly lifetime: SessionLifetime,
  ) {}

  /** The cookie's Max-Age: as long as the server would accept the session at most. */
  public cookieMaxAgeMs(method: SessionMethod): number {
    return method === "recovery" ? this.lifetime.recoveryMs : this.lifetime.absoluteMs;
  }

  public static hashToken(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }

  public static refreshTokenContext(sessionId: string): string {
    return `session:${sessionId}:refresh-token`;
  }

  public static idTokenContext(sessionId: string): string {
    return `session:${sessionId}:id-token`;
  }

  /** Creates a session and returns the raw token for the cookie. */
  public async create(userId: string, client: SessionClientInfo, options: SessionOptions = { method: "local" }): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    const id = SessionService.hashToken(token);
    const now = new Date();
    const lifetime = options.method === "recovery" ? this.lifetime.recoveryMs : this.lifetime.idleMs;
    const oidc = options.oidc;
    await this.database.fork().insert(Session, {
      id,
      user: userId,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + lifetime),
      ipAddress: client.ipAddress?.slice(0, 64) ?? null,
      userAgent: client.userAgent?.slice(0, 512) ?? null,
      method: options.method,
      provider: oidc?.providerId ?? null,
      idpSubject: oidc?.subject ?? null,
      idpSessionId: oidc?.idpSessionId?.slice(0, 255) ?? null,
      refreshTokenCiphertext: oidc?.refreshToken === undefined ? null : this.vault.encrypt(oidc.refreshToken, SessionService.refreshTokenContext(id)),
      idTokenCiphertext: oidc?.idToken === undefined ? null : this.vault.encrypt(oidc.idToken, SessionService.idTokenContext(id)),
      lastValidatedAt: oidc === undefined ? null : now,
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
    const absoluteEnd = session.createdAt.getTime() + (session.method === "recovery" ? this.lifetime.recoveryMs : this.lifetime.absoluteMs);
    if (session.expiresAt.getTime() <= now || absoluteEnd <= now) {
      await em.nativeDelete(Session, { id });
      return undefined;
    }
    const user = await em.findOne(User, { id: session.user });
    if (user === null || user.disabled) {
      await em.nativeDelete(Session, { id });
      return undefined;
    }
    // Recovery sessions are never extended: they end a fixed time after the link was used.
    if (session.method !== "recovery" && now - session.lastSeenAt.getTime() > this.lifetime.touchIntervalMs) {
      const expiresAt = Math.min(now + this.lifetime.idleMs, absoluteEnd);
      await em.nativeUpdate(Session, { id }, { lastSeenAt: new Date(now), expiresAt: new Date(expiresAt) });
    }
    return { sessionId: id, user, session };
  }

  /**
   * The session with this id (its hashed token) if it's still live and its user enabled; nothing is extended. For
   * long-lived work started by a request (a camera a widget watches), to check its viewer is still signed in.
   */
  public async activeById(sessionId: string): Promise<ActiveSession | undefined> {
    const em = this.database.fork();
    const session = await em.findOne(Session, { id: sessionId });
    const now = Date.now();
    const absoluteEnd = session === null ? 0 : session.createdAt.getTime() + (session.method === "recovery" ? this.lifetime.recoveryMs : this.lifetime.absoluteMs);
    if (session === null || session.expiresAt.getTime() <= now || absoluteEnd <= now) {
      return undefined;
    }
    const user = await em.findOne(User, { id: session.user });
    return user === null || user.disabled ? undefined : { sessionId, user, session };
  }

  /** Whether the user exists and isn't disabled (single-user auto-login, which has no session row). */
  public async isEnabledUser(userId: string): Promise<boolean> {
    const user = await this.database.fork().findOne(User, { id: userId });
    return user !== null && !user.disabled;
  }

  public refreshTokenOf(session: Session): string | undefined {
    const ciphertext = session.refreshTokenCiphertext ?? null;
    return ciphertext === null ? undefined : this.vault.decrypt(ciphertext, SessionService.refreshTokenContext(session.id));
  }

  public async markValidated(sessionId: string, refreshToken: string | undefined): Promise<void> {
    await this.database.fork().nativeUpdate(Session, { id: sessionId }, {
      lastValidatedAt: new Date(),
      ...(refreshToken === undefined ? {} : { refreshTokenCiphertext: this.vault.encrypt(refreshToken, SessionService.refreshTokenContext(sessionId)) }),
    });
  }

  /** For signing out of the provider too: the session's provider and its ID token (decrypted), if it's an OIDC session. */
  public async providerSignOutOf(sessionId: string): Promise<{ readonly providerId: string; readonly idToken: string | undefined } | undefined> {
    const session = await this.database.fork().findOne(Session, { id: sessionId });
    if (session?.provider === null || session?.provider === undefined) {
      return undefined;
    }
    const ciphertext = session.idTokenCiphertext ?? null;
    const idToken = ciphertext === null ? undefined : this.vault.decrypt(ciphertext, SessionService.idTokenContext(session.id));
    return { providerId: session.provider, idToken };
  }

  public async revoke(sessionId: string): Promise<void> {
    await this.database.fork().nativeDelete(Session, { id: sessionId });
    this.feed.signal();
  }

  public async revokeAllFor(userId: string): Promise<void> {
    await this.database.fork().nativeDelete(Session, { user: userId });
    this.feed.signal();
  }

  /** Ends every session of a user except one (e.g. after they change their own password). */
  public async revokeOthers(userId: string, keepSessionId: string): Promise<void> {
    await this.database.fork().nativeDelete(Session, { user: userId, id: { $ne: keepSessionId } });
    this.feed.signal();
  }

  /** Back-channel logout: ends sessions for an IdP session id, or for every session of a subject. */
  public async revokeIdpSessions(providerId: string, idpSessionId: string | undefined, subject: string | undefined): Promise<number> {
    const em = this.database.fork();
    let ended = 0;
    if (idpSessionId !== undefined) {
      ended = await em.nativeDelete(Session, { provider: providerId, idpSessionId });
    } else if (subject !== undefined) {
      ended = await em.nativeDelete(Session, { provider: providerId, idpSubject: subject });
    }
    this.feed.signal();
    return ended;
  }

  public async revokeByMethod(method: SessionMethod): Promise<number> {
    const ended = await this.database.fork().nativeDelete(Session, { method });
    this.feed.signal();
    return ended;
  }

  public async purgeExpired(): Promise<number> {
    return this.database.fork().nativeDelete(Session, { expiresAt: { $lte: new Date() } });
  }
}
