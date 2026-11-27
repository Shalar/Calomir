/**
 * Purpose: Keeps OIDC sessions honest: the IdP is asked again every few minutes whether the account is still valid.
 * Responsibilities: Refresh with the stored refresh token, re-apply group claims, rotate the stored token,
 *                   and end the session if the IdP refuses. Without a refresh token, an OIDC session is
 *                   capped at a short lifetime instead.
 * Public APIs: SessionRevalidator, REVALIDATION
 * Dependencies: ./oidc-provider.service, ./idp-account-sync, ./oidc-client, ../session-service
 * Notes: If the IdP is unreachable (not refusing), the session survives a grace period, then ends.
 *        Concurrent requests for one session share a single revalidation.
 */
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Session } from "../../db/entities/index.js";
import { type ActiveSession, SessionService } from "../session-service.js";
import { IdpAccountSync } from "./idp-account-sync.js";
import { OIDC_CLIENT_FACTORY, type OidcClientFactory } from "./oidc-client.js";
import { readIdentityClaims } from "./oidc-claims.js";
import { OidcProviderService } from "./oidc-provider.service.js";

export const REVALIDATION = {
  intervalMs: 5 * 60 * 1000,
  unreachableGraceMs: 60 * 60 * 1000,
  withoutRefreshTokenMs: 8 * 60 * 60 * 1000,
} as const;

@Injectable()
export class SessionRevalidator {
  private readonly logger = new Logger(SessionRevalidator.name);
  private readonly inFlight = new Map<string, Promise<boolean>>();

  public constructor(
    @Inject(OidcProviderService) private readonly providers: OidcProviderService,
    @Inject(OIDC_CLIENT_FACTORY) private readonly clients: OidcClientFactory,
    @Inject(IdpAccountSync) private readonly accounts: IdpAccountSync,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  /** Returns false if the session must end. Non-OIDC sessions and fresh OIDC sessions pass straight through. */
  public async ensureValid(active: ActiveSession): Promise<boolean> {
    const session = active.session;
    const lastValidated = session.lastValidatedAt?.getTime() ?? session.createdAt.getTime();
    if (session.method !== "oidc" || Date.now() - lastValidated < REVALIDATION.intervalMs) {
      return true;
    }
    let pending = this.inFlight.get(session.id);
    if (pending === undefined) {
      pending = this.revalidate(session, lastValidated).finally(() => { this.inFlight.delete(session.id); });
      this.inFlight.set(session.id, pending);
    }
    const valid = await pending;
    if (!valid) {
      await this.sessions.revoke(session.id);
    }
    return valid;
  }

  private async revalidate(session: Session, lastValidated: number): Promise<boolean> {
    const providerId = session.provider ?? null;
    const subject = session.idpSubject ?? null;
    const refreshToken = this.sessions.refreshTokenOf(session);
    if (providerId === null || subject === null) {
      return false;
    }
    if (refreshToken === undefined) {
      return Date.now() - session.createdAt.getTime() < REVALIDATION.withoutRefreshTokenMs;
    }
    let provider;
    try {
      provider = await this.providers.findById(providerId);
    } catch {
      return false;
    }
    if (!provider.enabled) {
      return false;
    }
    try {
      const client = await this.clients.clientFor(this.providers.settingsFor(provider));
      const tokens = await client.refresh(refreshToken, subject);
      const userInfo = await client.userInfo(tokens.accessToken, subject).catch(() => ({}));
      const claims = readIdentityClaims({ ...userInfo, ...tokens.idTokenClaims, sub: subject }, provider.usernameClaim, provider.groupsClaim);
      if (!(await this.accounts.refreshGroups(providerId, subject, claims.groups))) {
        return false;
      }
      await this.sessions.markValidated(session.id, tokens.refreshToken);
      return true;
    } catch (error: unknown) {
      if (SessionRevalidator.isRefusal(error)) {
        return false;
      }
      this.logger.warn(`Could not reach the IdP to revalidate a session: ${error instanceof Error ? error.message : "unknown error"}`);
      return Date.now() - lastValidated < REVALIDATION.unreachableGraceMs;
    }
  }

  /** True when the IdP answered and said no (e.g. invalid_grant), as opposed to being unreachable. */
  private static isRefusal(error: unknown): boolean {
    if (typeof error !== "object" || error === null) {
      return false;
    }
    const record = error as { error?: unknown; status?: unknown; name?: unknown };
    return typeof record.error === "string" || (typeof record.status === "number" && record.status >= 400 && record.status < 500) || record.name === "ResponseBodyError";
  }
}
