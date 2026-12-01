/**
 * Purpose: The provider-neutral interface the dashboard uses to talk to any OpenID Connect provider.
 * Responsibilities: Define what sign-in, refresh and logout-token checks need, so no IdP-specific SDK
 *                   (or even the OIDC library) leaks into the rest of the app.
 * Public APIs: OidcClient, OidcClientFactory, OidcProviderSettings, AuthorizationStart, TokenSet
 * Dependencies: none
 * Notes: Implemented by OpenIdClientAdapter (openid-client). Tests can substitute their own.
 */
export interface OidcProviderSettings {
  readonly id: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string | undefined;
  readonly scopes: string;
  readonly allowInsecureHttp: boolean;
  /** Changes whenever the settings change, so cached discovery results are dropped. */
  readonly revision: string;
}

export interface AuthorizationStart {
  readonly url: URL;
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
}

export interface TokenSet {
  /** Validated ID token claims (signature, issuer, audience, expiry and nonce already checked). */
  readonly idTokenClaims: Readonly<Record<string, unknown>>;
  readonly accessToken: string;
  readonly refreshToken: string | undefined;
  /** The raw ID token, kept (encrypted) only as id_token_hint for signing out of the provider. */
  readonly idToken: string | undefined;
}

export interface AuthorizationOptions {
  /** "none": the provider must answer without showing anything (silent sign-in); it errors if it can't. */
  readonly prompt?: "none";
}

export interface OidcClient {
  startAuthorization(redirectUri: string, options?: AuthorizationOptions): Promise<AuthorizationStart>;
  /** The provider's end-session (RP-initiated logout) URL, or undefined if it doesn't advertise one. */
  endSessionUrl(parameters: { readonly idTokenHint: string | undefined; readonly postLogoutRedirectUri: string }): URL | undefined;
  /** Exchanges the code at `callbackUrl`, checking state, nonce and PKCE. Throws on any mismatch. */
  completeAuthorization(callbackUrl: URL, expected: { readonly state: string; readonly nonce: string; readonly codeVerifier: string }): Promise<TokenSet>;
  refresh(refreshToken: string, expectedSubject: string): Promise<TokenSet>;
  /** Userinfo claims for the access token, checked against the expected subject. */
  userInfo(accessToken: string, expectedSubject: string): Promise<Readonly<Record<string, unknown>>>;
  /** Verifies a back-channel logout token and returns its claims. Throws if it isn't valid. */
  verifyLogoutToken(logoutToken: string): Promise<Readonly<Record<string, unknown>>>;
}

export interface OidcClientFactory {
  clientFor(settings: OidcProviderSettings): Promise<OidcClient>;
}

export const OIDC_CLIENT_FACTORY = Symbol("OIDC_CLIENT_FACTORY");
