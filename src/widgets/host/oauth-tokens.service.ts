/**
 * Purpose: Keeps people's OAuth access tokens fresh: refreshed with their refresh token shortly before they run out.
 * Responsibilities: Give the call path a person's access token for a service entry, refreshing it first when it ends
 *                   within a minute (one refresh at a time per person and service); revoke a person's token at the
 *                   provider when they sign out.
 * Public APIs: OAuthTokensService
 * Dependencies: @nestjs/common, ../../errors/app-errors, ./service-http, ./user-sign-ins.service, ./oauth-clients.service,
 *               ./oauth, ./widget-manifest
 * Notes: A refresh the provider refuses means the person must sign in again: the call answers "sign in needed". The
 *        admin's client is read only for the refresh, never kept in memory.
 */
import { Inject, Injectable } from "@nestjs/common";
import { SignInNeededError } from "../../errors/app-errors.js";
import { OAuth, type OAuthSpec, type OAuthTokens } from "./oauth.js";
import { OAuthClientsService } from "./oauth-clients.service.js";
import type { Credential } from "./service-credentials.js";
import { ServiceHttp } from "./service-http.js";
import { UserSignInsService } from "./user-sign-ins.service.js";

/** Refresh this long before a token runs out. */
const EARLY_MS = 60_000;

@Injectable()
export class OAuthTokensService {
  private readonly refreshing = new Map<string, Promise<OAuthTokens>>();

  public constructor(
    @Inject(UserSignInsService) private readonly signIns: UserSignInsService,
    @Inject(OAuthClientsService) private readonly clients: OAuthClientsService,
    @Inject(ServiceHttp) private readonly http: ServiceHttp,
  ) {}

  /**
   * The person's access token for the entry at `url`, refreshed first if it's about to run out; undefined if not signed
   * in, or signed in at another address.
   */
  public async credentialFor(spec: OAuthSpec, label: string, widgetId: string, userId: string, entryId: string, url: string): Promise<Credential | undefined> {
    const tokens = await this.signIns.oauthTokensFor(widgetId, userId, entryId, url);
    if (tokens === undefined) {
      return undefined;
    }
    if (tokens.expiresAt === undefined || tokens.expiresAt - Date.now() > EARLY_MS) {
      return { type: "key", value: tokens.accessToken };
    }
    if (tokens.refreshToken === undefined) {
      throw new SignInNeededError(`Your ${label} sign-in has run out. Sign in again.`);
    }
    const key = `${widgetId}:${userId}:${entryId}`;
    let running = this.refreshing.get(key);
    if (running === undefined) {
      running = this.refresh(spec, label, widgetId, userId, entryId, tokens.refreshToken).finally(() => { this.refreshing.delete(key); });
      this.refreshing.set(key, running);
    }
    return { type: "key", value: (await running).accessToken };
  }

  /** Revokes the person's token at the provider, if it has a revoke endpoint (best effort). */
  public async revoke(spec: OAuthSpec, label: string, widgetId: string, userId: string, entryId: string, url: string): Promise<void> {
    const tokens = await this.signIns.oauthTokensFor(widgetId, userId, entryId, url);
    const client = await this.clients.clientFor(widgetId, entryId);
    if (tokens !== undefined && client !== undefined) {
      await new OAuth(this.http, label).revoke(spec, client, tokens.refreshToken ?? tokens.accessToken);
    }
  }

  private async refresh(spec: OAuthSpec, label: string, widgetId: string, userId: string, entryId: string, refreshToken: string): Promise<OAuthTokens> {
    const client = await this.clients.clientFor(widgetId, entryId);
    if (client === undefined) {
      throw new SignInNeededError(`${label} needs its app registered again by an admin.`);
    }
    let tokens: OAuthTokens;
    try {
      tokens = await new OAuth(this.http, label).refresh(spec, client, refreshToken);
    } catch {
      throw new SignInNeededError(`${label} no longer accepts your sign-in. Sign in again.`);
    }
    await this.signIns.updateOAuth(widgetId, userId, entryId, tokens);
    return tokens;
  }
}
