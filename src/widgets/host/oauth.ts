/**
 * Purpose: OAuth 2 for services people sign in to themselves (Google, Microsoft, Trakt, Spotify, Nextcloud…): the
 *          person allows Calomir at the provider, for the scopes the widget declares, and Calomir gets a token for them.
 * Responsibilities: The manifest's `oauth` (endpoints, scopes, extra authorize parameters, how the client
 *                   authenticates); PKCE; the authorize address; the token requests (code, device code, refresh) and
 *                   their answers; starting and polling the device flow (RFC 8628); revoking; and checking an admin's
 *                   client id and secret without a person (an invalid code: only "unknown client" refuses it).
 * Public APIs: oauthSchema, OAuthSpec, OAuthClient, OAuthTokens, pkcePair, authorizeAddress, OAuth
 * Dependencies: node:crypto, zod, ../../errors/app-errors, ./service-http
 * Notes: The endpoints are the manifest's (https only, shown in review), the client the admin's; tokens are a person's
 *        own. The client secret goes only to the token and revoke endpoints. Token answers are read through the
 *        sign-in path (no redirects, timeouts, size limits), and never put in errors.
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { ServiceCallError } from "../../errors/app-errors.js";
import type { ServiceHttp } from "./service-http.js";

/** An https address (or plain http on this machine's loopback, as OAuth allows, for local services and tests). */
const httpsUrl = z.url({ protocol: /^https?$/ }).max(500).refine((value) => {
  const url = new URL(value);
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  return url.username === "" && url.password === "" && url.hash === "" && (url.protocol === "https:" || loopback);
}, "Give a plain https:// address.");

export const oauthSchema = z.object({
  /** Where people allow Calomir (the browser flow, back to Calomir's callback). */
  authorizeUrl: httpsUrl.optional(),
  tokenUrl: httpsUrl,
  /** The device flow (RFC 8628): a code people enter at the provider; no address back to Calomir needed. */
  deviceUrl: httpsUrl.optional(),
  /** Where a token is revoked when someone signs out (RFC 7009). */
  revokeUrl: httpsUrl.optional(),
  scopes: z.array(z.string().regex(/^[\x21\x23-\x5B\x5D-\x7E]{1,200}$/)).max(20).default([]),
  /** Fixed extra parameters for the authorize address (Google: access_type=offline, prompt=consent). */
  authorizeParams: z.record(z.string().regex(/^[a-z_]{1,40}$/), z.string().max(200).regex(/^[\x20-\x7E]*$/)).default({}),
  /** How the client authenticates at the token endpoint: in the form (the default) or with HTTP Basic. */
  clientAuth: z.enum(["post", "basic"]).default("post"),
}).strict().refine((spec) => spec.authorizeUrl !== undefined || spec.deviceUrl !== undefined, "OAuth needs an authorizeUrl, a deviceUrl, or both.");

export type OAuthSpec = z.infer<typeof oauthSchema>;

/** The app the admin registered at the provider. */
export interface OAuthClient {
  readonly clientId: string;
  readonly clientSecret?: string;
}

/** What a token request gives. */
export interface OAuthTokens {
  readonly accessToken: string;
  readonly refreshToken?: string;
  /** Milliseconds since the epoch, if the provider said. */
  readonly expiresAt?: number;
}

const tokenAnswer = z.object({
  access_token: z.string().min(1).max(8000),
  refresh_token: z.string().min(1).max(8000).optional(),
  expires_in: z.coerce.number().int().positive().max(10 * 365 * 86_400).optional(),
  token_type: z.string().optional(),
});
const errorAnswer = z.object({ error: z.string().max(100) });
const deviceAnswer = z.object({
  device_code: z.string().min(1).max(2000),
  user_code: z.string().min(1).max(64),
  verification_uri: httpsUrl.optional(),
  verification_url: httpsUrl.optional(),
  verification_uri_complete: httpsUrl.optional(),
  interval: z.coerce.number().int().min(1).max(60).optional(),
  expires_in: z.coerce.number().int().positive().max(3600).optional(),
});

/** A PKCE verifier and its S256 challenge. */
export function pkcePair(): { readonly verifier: string; readonly challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

/** The address people allow Calomir at: the manifest's authorize endpoint with the client, scopes, state and PKCE. */
export function authorizeAddress(spec: OAuthSpec, client: OAuthClient, redirectUri: string, state: string, challenge: string): string {
  if (spec.authorizeUrl === undefined) {
    throw new ServiceCallError("This service has no sign-in page to send you to.");
  }
  const url = new URL(spec.authorizeUrl);
  for (const [name, value] of Object.entries(spec.authorizeParams)) {
    url.searchParams.set(name, value);
  }
  const fixed = { response_type: "code", client_id: client.clientId, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: "S256", ...(spec.scopes.length === 0 ? {} : { scope: spec.scopes.join(" ") }) };
  for (const [name, value] of Object.entries(fixed)) {
    url.searchParams.set(name, value);
  }
  return url.toString();
}

/** The token endpoint's answer: tokens, or the OAuth error it gave (authorization_pending, invalid_grant…). */
type TokenResult = { readonly tokens: OAuthTokens } | { readonly error: string };

export class OAuth {
  public constructor(private readonly http: ServiceHttp, private readonly service: string) {}

  /** Exchanges a browser flow's code for tokens. */
  public async exchangeCode(spec: OAuthSpec, client: OAuthClient, code: string, redirectUri: string, verifier: string): Promise<OAuthTokens> {
    return this.tokensOrThrow(await this.token(spec, client, { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier }));
  }

  public async refresh(spec: OAuthSpec, client: OAuthClient, refreshToken: string): Promise<OAuthTokens> {
    const tokens = this.tokensOrThrow(await this.token(spec, client, { grant_type: "refresh_token", refresh_token: refreshToken }));
    // Many providers keep the refresh token as it was and don't send it again.
    return tokens.refreshToken === undefined ? { ...tokens, refreshToken } : tokens;
  }

  /** Starts the device flow: the code to show, where to enter it, and how often to ask. */
  public async startDevice(spec: OAuthSpec, client: OAuthClient): Promise<{ readonly deviceCode: string; readonly userCode: string; readonly url: string; readonly interval: number; readonly expiresAt: number }> {
    if (spec.deviceUrl === undefined) {
      throw new ServiceCallError(`${this.service} has no device sign-in.`);
    }
    const answer = await this.post(spec.deviceUrl, spec, client, { ...(spec.scopes.length === 0 ? {} : { scope: spec.scopes.join(" ") }) });
    const parsed = deviceAnswer.safeParse(OAuth.json(answer.text));
    const url = parsed.success ? parsed.data.verification_uri_complete ?? parsed.data.verification_uri ?? parsed.data.verification_url : undefined;
    if (answer.status < 200 || answer.status >= 300 || !parsed.success || url === undefined) {
      throw new ServiceCallError(`${this.service} didn't start a sign-in. Check that the app an admin registered allows the device flow.`);
    }
    return { deviceCode: parsed.data.device_code, userCode: parsed.data.user_code, url, interval: parsed.data.interval ?? 5, expiresAt: Date.now() + (parsed.data.expires_in ?? 600) * 1000 };
  }

  /** Asks whether the person entered the code yet: tokens, "waiting" (or "slower"), or a refusal. */
  public async pollDevice(spec: OAuthSpec, client: OAuthClient, deviceCode: string): Promise<OAuthTokens | "waiting" | "slower"> {
    const result = await this.token(spec, client, { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: deviceCode });
    if ("tokens" in result) {
      return result.tokens;
    }
    if (result.error === "authorization_pending") {
      return "waiting";
    }
    if (result.error === "slow_down") {
      return "slower";
    }
    throw new ServiceCallError(result.error === "access_denied" ? `You didn't allow Calomir at ${this.service}.` : `The ${this.service} sign-in ran out of time or was refused. Start again.`);
  }

  /** Revokes a token at the provider (best effort: a sign-out never fails because of it). */
  public async revoke(spec: OAuthSpec, client: OAuthClient, token: string): Promise<void> {
    if (spec.revokeUrl !== undefined) {
      await this.post(spec.revokeUrl, spec, client, { token }).catch(() => undefined);
    }
  }

  /**
   * Whether the provider knows this client: a token request with a code that can't be valid. Only "unknown client"
   * (invalid_client, or 401) refuses it; anything else (invalid_grant, most often) means the client was accepted.
   */
  public async checkClient(spec: OAuthSpec, client: OAuthClient): Promise<void> {
    const answer = await this.post(spec.tokenUrl, spec, client, spec.authorizeUrl === undefined
      ? { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: "calomir-client-check" }
      : { grant_type: "authorization_code", code: "calomir-client-check", redirect_uri: "https://calomir.invalid/check", code_verifier: "calomir-client-check-calomir-client-check-0" });
    const error = errorAnswer.safeParse(OAuth.json(answer.text));
    if (answer.status === 401 || (error.success && (error.data.error === "invalid_client" || error.data.error === "unauthorized_client"))) {
      throw new ServiceCallError(`${this.service} didn't accept this client id or secret.`);
    }
    if (answer.status >= 500) {
      throw new ServiceCallError(`${this.service} answered with HTTP ${String(answer.status)}.`);
    }
  }

  private async token(spec: OAuthSpec, client: OAuthClient, form: Record<string, string>): Promise<TokenResult> {
    const answer = await this.post(spec.tokenUrl, spec, client, form);
    const body = OAuth.json(answer.text);
    const tokens = tokenAnswer.safeParse(body);
    if (answer.status >= 200 && answer.status < 300 && tokens.success) {
      return { tokens: { accessToken: tokens.data.access_token, ...(tokens.data.refresh_token === undefined ? {} : { refreshToken: tokens.data.refresh_token }), ...(tokens.data.expires_in === undefined ? {} : { expiresAt: Date.now() + tokens.data.expires_in * 1000 }) } };
    }
    const error = errorAnswer.safeParse(body);
    return { error: error.success ? error.data.error : `http_${String(answer.status)}` };
  }

  private tokensOrThrow(result: TokenResult): OAuthTokens {
    if ("tokens" in result) {
      return result.tokens;
    }
    throw new ServiceCallError(result.error === "invalid_grant" ? `${this.service} no longer accepts this sign-in. Sign in again.` : `${this.service} refused the sign-in (${result.error}).`);
  }

  /** A form POST with the client's authentication, read without throwing (the caller judges the answer). */
  private async post(url: string, spec: OAuthSpec, client: OAuthClient, form: Record<string, string>): Promise<{ readonly status: number; readonly text: string }> {
    const basic = spec.clientAuth === "basic";
    const credentials = basic ? {} : { client_id: client.clientId, ...(client.clientSecret === undefined ? {} : { client_secret: client.clientSecret }) };
    const headers = basic ? { Authorization: `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${encodeURIComponent(client.clientSecret ?? "")}`).toString("base64")}` } : {};
    return this.http.signIn({ service: this.service, url, publicOnly: false, headers, form: { ...form, ...credentials } });
  }

  private static json(text: string): unknown {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }
}
