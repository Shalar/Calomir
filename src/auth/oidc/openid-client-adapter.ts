/**
 * Purpose: OidcClient implemented with openid-client (Authorization Code + PKCE) and jose (logout tokens).
 * Responsibilities: Discover provider metadata (cached per settings revision), build authorization URLs
 *                   with state, nonce and S256 PKCE, exchange codes, refresh tokens, read userinfo, and
 *                   verify back-channel logout tokens against the provider's JWKS.
 * Public APIs: OpenIdClientFactory
 * Dependencies: openid-client, jose, ./oidc-client
 * Notes: http:// issuers are refused unless the provider explicitly allows them. ID token signatures are
 *        always verified (non-repudiation checks), not only trusted because they came over TLS.
 */
import * as client from "openid-client";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { AuthorizationOptions, AuthorizationStart, OidcClient, OidcClientFactory, OidcProviderSettings, TokenSet } from "./oidc-client.js";

const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

class OpenIdClient implements OidcClient {
  private jwks: JWTVerifyGetKey | undefined;

  public constructor(
    private readonly config: client.Configuration,
    private readonly settings: OidcProviderSettings,
  ) {}

  public async startAuthorization(redirectUri: string, options: AuthorizationOptions = {}): Promise<AuthorizationStart> {
    const codeVerifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const url = client.buildAuthorizationUrl(this.config, {
      redirect_uri: redirectUri,
      scope: this.settings.scopes,
      response_type: "code",
      code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: "S256",
      state,
      nonce,
      ...(options.prompt === undefined ? {} : { prompt: options.prompt }),
    });
    return { url, state, nonce, codeVerifier };
  }

  public async completeAuthorization(callbackUrl: URL, expected: { readonly state: string; readonly nonce: string; readonly codeVerifier: string }): Promise<TokenSet> {
    const tokens = await client.authorizationCodeGrant(this.config, callbackUrl, {
      pkceCodeVerifier: expected.codeVerifier,
      expectedState: expected.state,
      expectedNonce: expected.nonce,
      idTokenExpected: true,
    });
    return OpenIdClient.toTokenSet(tokens);
  }

  public endSessionUrl(parameters: { readonly idTokenHint: string | undefined; readonly postLogoutRedirectUri: string }): URL | undefined {
    if (this.config.serverMetadata().end_session_endpoint === undefined) {
      return undefined;
    }
    return client.buildEndSessionUrl(this.config, {
      client_id: this.settings.clientId,
      post_logout_redirect_uri: parameters.postLogoutRedirectUri,
      ...(parameters.idTokenHint === undefined ? {} : { id_token_hint: parameters.idTokenHint }),
    });
  }

  public async refresh(refreshToken: string, expectedSubject: string): Promise<TokenSet> {
    const tokens = await client.refreshTokenGrant(this.config, refreshToken);
    const set = OpenIdClient.toTokenSet(tokens, refreshToken);
    if (set.idTokenClaims["sub"] !== undefined && set.idTokenClaims["sub"] !== expectedSubject) {
      throw new Error("The refreshed ID token is for a different subject.");
    }
    return set;
  }

  public async userInfo(accessToken: string, expectedSubject: string): Promise<Readonly<Record<string, unknown>>> {
    return client.fetchUserInfo(this.config, accessToken, expectedSubject);
  }

  public async verifyLogoutToken(logoutToken: string): Promise<Readonly<Record<string, unknown>>> {
    const metadata = this.config.serverMetadata();
    if (metadata.jwks_uri === undefined) {
      throw new Error("The provider publishes no JWKS.");
    }
    this.jwks ??= createRemoteJWKSet(new URL(metadata.jwks_uri));
    const { payload } = await jwtVerify(logoutToken, this.jwks, {
      issuer: metadata.issuer,
      audience: this.settings.clientId,
      maxTokenAge: "5m",
    });
    const events = payload["events"];
    if (typeof events !== "object" || events === null || !(BACKCHANNEL_LOGOUT_EVENT in events)) {
      throw new Error("Not a back-channel logout token.");
    }
    if ("nonce" in payload) {
      throw new Error("Logout tokens must not contain a nonce.");
    }
    if (payload.sub === undefined && payload["sid"] === undefined) {
      throw new Error("Logout token names neither a subject nor a session.");
    }
    return payload;
  }

  private static toTokenSet(tokens: client.TokenEndpointResponse & client.TokenEndpointResponseHelpers, previousRefreshToken?: string): TokenSet {
    return {
      idTokenClaims: tokens.claims() ?? {},
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? previousRefreshToken,
      idToken: tokens.id_token,
    };
  }
}

export class OpenIdClientFactory implements OidcClientFactory {
  private readonly cache = new Map<string, { readonly revision: string; readonly client: Promise<OidcClient> }>();

  public async clientFor(settings: OidcProviderSettings): Promise<OidcClient> {
    const cached = this.cache.get(settings.id);
    if (cached?.revision === settings.revision) {
      return cached.client;
    }
    const created = OpenIdClientFactory.discover(settings);
    this.cache.set(settings.id, { revision: settings.revision, client: created });
    created.catch(() => { this.cache.delete(settings.id); });
    return created;
  }

  private static async discover(settings: OidcProviderSettings): Promise<OidcClient> {
    const issuer = new URL(settings.issuer);
    if (issuer.protocol !== "https:" && !settings.allowInsecureHttp) {
      throw new Error("The issuer must use https unless the provider allows insecure HTTP.");
    }
    const authentication = settings.clientSecret === undefined ? client.None() : client.ClientSecretBasic(settings.clientSecret);
    const config = await client.discovery(issuer, settings.clientId, undefined, authentication, {
      timeout: 10,
      // Always verify ID token signatures against the JWKS. openid-client otherwise trusts TLS for tokens
      // from the token endpoint (allowed by OIDC Core 3.1.3.7), which is no protection over plain HTTP.
      // allowInsecureRequests is opt-in per provider, for an IdP on a trusted LAN without TLS.
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- deprecated only as a "think twice" marker
      execute: [client.enableNonRepudiationChecks, ...(settings.allowInsecureHttp ? [client.allowInsecureRequests] : [])],
    });
    return new OpenIdClient(config, settings);
  }
}
