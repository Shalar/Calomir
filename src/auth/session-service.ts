/**
 * Purpose: Creates, looks up, extends and revokes server-side sessions.
 * Responsibilities: Issue random session tokens, store only their SHA-256, slide expiry on use, cap total
 *                   age (shorter for recovery sessions), and keep OIDC state (provider, encrypted refresh
 *                   token, IdP session id and subject, last revalidation).
 * Public APIs: SessionService, ActiveSession, SessionOptions, SESSION_LIFETIME
 * Dependencies: node:crypto, @nestjs/common, ../db, ../secrets/secret-vault
 * Notes: The raw token never touches the database or logs. Refresh tokens are encrypted with the
 *        session id as context, so they can't be replayed from another row.
 */
import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Session, User } from "../db/entities/index.js";
import type { SessionMethod } from "../db/entities/session.entity.js";
import { SecretVault } from "../secrets/secret-vault.js";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const SESSION_LIFETIME = {
  /** A session expires after this long without use. */
  idleMs: 14 * DAY_MS,
  /** No session lives longer than this, however often it's used. */
  absoluteMs: 90 * DAY_MS,
  /** Sessions opened with a host-issued recovery link. */
  recoveryAbsoluteMs: 60 * MINUTE_MS,
  /** lastSeenAt/expiresAt are written at most this often per session. */
  touchIntervalMs: 60 * MINUTE_MS,
} as const;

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
  };
}

@Injectable()
export class SessionService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  public static hashToken(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }

  public static refreshTokenContext(sessionId: string): string {
    return `session:${sessionId}:refresh-token`;
  }

  /** Creates a session and returns the raw token for the cookie. */
  public async create(userId: string, client: SessionClientInfo, options: SessionOptions = { method: "local" }): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    const id = SessionService.hashToken(token);
    const now = new Date();
    const lifetime = options.method === "recovery" ? SESSION_LIFETIME.recoveryAbsoluteMs : SESSION_LIFETIME.idleMs;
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
    const absoluteEnd = session.createdAt.getTime() + (session.method === "recovery" ? SESSION_LIFETIME.recoveryAbsoluteMs : SESSION_LIFETIME.absoluteMs);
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
    return { sessionId: id, user, session };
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

  public async revoke(sessionId: string): Promise<void> {
    await this.database.fork().nativeDelete(Session, { id: sessionId });
  }

  public async revokeAllFor(userId: string): Promise<void> {
    await this.database.fork().nativeDelete(Session, { user: userId });
  }

  /** Back-channel logout: ends sessions for an IdP session id, or for every session of a subject. */
  public async revokeIdpSessions(providerId: string, idpSessionId: string | undefined, subject: string | undefined): Promise<number> {
    const em = this.database.fork();
    if (idpSessionId !== undefined) {
      return em.nativeDelete(Session, { provider: providerId, idpSessionId });
    }
    return subject === undefined ? 0 : em.nativeDelete(Session, { provider: providerId, idpSubject: subject });
  }

  public async revokeByMethod(method: SessionMethod): Promise<number> {
    return this.database.fork().nativeDelete(Session, { method });
  }

  public async purgeExpired(): Promise<number> {
    return this.database.fork().nativeDelete(Session, { expiresAt: { $lte: new Date() } });
  }
}
