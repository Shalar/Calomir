/**
 * Purpose: Handles OIDC Back-Channel Logout requests from a provider.
 * Responsibilities: Verify the logout token (signature, issuer, audience, age, event, no nonce) and end
 *                   the matching sessions by IdP session id or subject.
 * Public APIs: BackchannelLogoutService
 * Dependencies: ./oidc-provider.service, ./oidc-client, ../session-service
 * Notes: Called server-to-server by the IdP, so it is public and exempt from the browser JSON rule.
 */
import { Inject, Injectable } from "@nestjs/common";
import { InvalidInputError } from "../../errors/app-errors.js";
import { SessionService } from "../session-service.js";
import { OIDC_CLIENT_FACTORY, type OidcClientFactory } from "./oidc-client.js";
import { OidcProviderService } from "./oidc-provider.service.js";

@Injectable()
export class BackchannelLogoutService {
  public constructor(
    @Inject(OidcProviderService) private readonly providers: OidcProviderService,
    @Inject(OIDC_CLIENT_FACTORY) private readonly clients: OidcClientFactory,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  public async handle(slug: string, logoutToken: string): Promise<number> {
    const provider = await this.providers.findBySlug(slug);
    const client = await this.clients.clientFor(this.providers.settingsFor(provider));
    let claims: Readonly<Record<string, unknown>>;
    try {
      claims = await client.verifyLogoutToken(logoutToken);
    } catch {
      throw new InvalidInputError("The logout token is not valid.");
    }
    const sid = typeof claims["sid"] === "string" ? claims["sid"] : undefined;
    const sub = typeof claims["sub"] === "string" ? claims["sub"] : undefined;
    return this.sessions.revokeIdpSessions(provider.id, sid, sub);
  }
}
