/**
 * Purpose: A small, real OpenID Provider over HTTP for integration tests.
 * Responsibilities: Serve discovery and JWKS, an authorize endpoint that signs in a chosen test user,
 *                   a token endpoint (authorization code with S256 PKCE, refresh), userinfo, an end-session endpoint
 *                   (RP-initiated logout), and helpers that mint back-channel logout tokens. Hooks let a test tamper
 *                   with the next ID token. `currentUser` is who is signed in at the IdP: prompt=none answers
 *                   login_required when nobody is.
 * Public APIs: FakeIdp, FakeIdpUser, IdTokenTamper
 * Dependencies: node:http, node:crypto, express, jose
 * Notes: The dashboard talks to it through openid-client exactly as it would to Keycloak or Authentik, so
 *        state, nonce, PKCE, signature, issuer and audience checks all really run. HTTP only, so providers
 *        that use it must set allowInsecureHttp.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Request, type Response } from "express";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from "jose";

export interface FakeIdpUser {
  readonly sub: string;
  readonly preferredUsername: string;
  readonly email?: string;
  /** Sent as email_verified when set. */
  readonly emailVerified?: boolean;
  groups: string[];
}

export interface IdTokenTamper {
  readonly nonce?: string;
  readonly audience?: string;
  readonly issuer?: string;
  /** Sign with a key that isn't in the JWKS. */
  readonly foreignKey?: boolean;
}

interface PendingCode {
  readonly user: FakeIdpUser;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly nonce: string | undefined;
  readonly codeChallenge: string;
  readonly sid: string;
}

const KEY_ID = "fake-idp-key";

export class FakeIdp {
  public readonly clientId = "calomir-test";
  public readonly clientSecret = "fake-idp-client-secret";
  public currentUser: FakeIdpUser | undefined;
  /** Applied to the next ID token only. */
  public nextTamper: IdTokenTamper | undefined;
  /** When set, the token endpoint refuses refresh grants (as if the user was disabled at the IdP). */
  public refuseRefresh = false;
  public readonly users = new Map<string, FakeIdpUser>();
  /** Every end-session (RP-initiated logout) request, newest last. */
  public readonly endSessions: URLSearchParams[] = [];
  private readonly codes = new Map<string, PendingCode>();
  private readonly refreshTokens = new Map<string, { readonly user: FakeIdpUser; readonly sid: string }>();
  private readonly accessTokens = new Map<string, FakeIdpUser>();

  private constructor(
    private readonly server: Server,
    public readonly issuer: string,
    private readonly privateKey: CryptoKey,
    private readonly publicJwk: JWK,
    private readonly foreignKey: CryptoKey,
  ) {}

  public static async start(): Promise<FakeIdp> {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const foreign = await generateKeyPair("RS256");
    const publicJwk = { ...(await exportJWK(publicKey)), kid: KEY_ID, alg: "RS256", use: "sig" };
    const app = express();
    const server = createServer(app);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const issuer = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    const idp = new FakeIdp(server, issuer, privateKey, publicJwk, foreign.privateKey);
    idp.routes(app);
    return idp;
  }

  public addUser(user: FakeIdpUser): FakeIdpUser {
    this.users.set(user.sub, user);
    return user;
  }

  /** Follows the dashboard's redirect to the authorize endpoint and returns the callback URL it redirects back to. */
  public async authorize(authorizeUrl: string): Promise<URL> {
    const response = await fetch(authorizeUrl, { redirect: "manual" });
    const location = response.headers.get("location");
    if (response.status !== 302 || location === null) {
      throw new Error(`Fake IdP authorize failed: ${String(response.status)} ${await response.text()}`);
    }
    return new URL(location);
  }

  public async logoutToken(claims: { readonly sub?: string; readonly sid?: string }, options: { readonly foreignKey?: boolean; readonly audience?: string } = {}): Promise<string> {
    return new SignJWT({ ...claims, events: { "http://schemas.openid.net/event/backchannel-logout": {} }, jti: randomUUID() })
      .setProtectedHeader({ alg: "RS256", kid: KEY_ID, typ: "logout+jwt" })
      .setIssuer(this.issuer)
      .setAudience(options.audience ?? this.clientId)
      .setIssuedAt()
      .setExpirationTime("2m")
      .sign(options.foreignKey === true ? this.foreignKey : this.privateKey);
  }

  /** The sid of the most recent sign-in for a subject. */
  public lastSidFor(sub: string): string | undefined {
    let last: string | undefined;
    for (const entry of this.refreshTokens.values()) {
      if (entry.user.sub === sub) {
        last = entry.sid;
      }
    }
    return last;
  }

  public async stop(): Promise<void> {
    await new Promise<void>((resolveClose) => this.server.close(() => { resolveClose(); }));
  }

  private routes(app: express.Express): void {
    app.use(express.urlencoded({ extended: false }));
    app.get("/.well-known/openid-configuration", (_request, response) => {
      response.json({
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        userinfo_endpoint: `${this.issuer}/userinfo`,
        jwks_uri: `${this.issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic"],
        end_session_endpoint: `${this.issuer}/end-session`,
        backchannel_logout_supported: true,
        backchannel_logout_session_supported: true,
      });
    });
    app.get("/jwks", (_request, response) => { response.json({ keys: [this.publicJwk] }); });
    app.get("/authorize", (request, response) => { this.handleAuthorize(request, response); });
    app.post("/token", (request, response) => { void this.handleToken(request, response); });
    app.get("/end-session", (request, response) => {
      const params = new URLSearchParams(request.query as Record<string, string>);
      this.endSessions.push(params);
      this.currentUser = undefined;
      const back = params.get("post_logout_redirect_uri");
      if (back === null) {
        response.send("signed out");
      } else {
        response.redirect(302, back);
      }
    });
    app.get("/userinfo", (request, response) => {
      const user = this.accessTokens.get((request.headers.authorization ?? "").replace(/^Bearer /, ""));
      if (user === undefined) {
        response.status(401).json({ error: "invalid_token" });
        return;
      }
      response.json({ sub: user.sub, preferred_username: user.preferredUsername, email: user.email, groups: user.groups });
    });
  }

  private handleAuthorize(request: Request, response: Response): void {
    const query = request.query as Record<string, string | undefined>;
    if (query["prompt"] === "none" && this.currentUser === undefined && query["redirect_uri"] !== undefined && query["client_id"] === this.clientId) {
      const declined = new URL(query["redirect_uri"]);
      declined.searchParams.set("error", "login_required");
      if (query["state"] !== undefined) {
        declined.searchParams.set("state", query["state"]);
      }
      response.redirect(302, declined.toString());
      return;
    }
    if (this.currentUser === undefined || query["client_id"] !== this.clientId || query["code_challenge_method"] !== "S256" || query["redirect_uri"] === undefined) {
      response.status(400).send("bad authorize request");
      return;
    }
    const code = randomBytes(16).toString("hex");
    this.codes.set(code, {
      user: this.currentUser,
      clientId: this.clientId,
      redirectUri: query["redirect_uri"],
      nonce: query["nonce"],
      codeChallenge: query["code_challenge"] ?? "",
      sid: randomUUID(),
    });
    const target = new URL(query["redirect_uri"]);
    target.searchParams.set("code", code);
    if (query["state"] !== undefined) {
      target.searchParams.set("state", query["state"]);
    }
    response.redirect(302, target.toString());
  }

  private async handleToken(request: Request, response: Response): Promise<void> {
    if (!this.validClientAuth(request.headers.authorization)) {
      response.status(401).json({ error: "invalid_client" });
      return;
    }
    const body = request.body as Record<string, string | undefined>;
    if (body["grant_type"] === "authorization_code") {
      const pending = this.codes.get(body["code"] ?? "");
      this.codes.delete(body["code"] ?? "");
      const challenge = createHash("sha256").update(body["code_verifier"] ?? "").digest("base64url");
      if (pending === undefined || pending.redirectUri !== body["redirect_uri"] || pending.codeChallenge !== challenge) {
        response.status(400).json({ error: "invalid_grant" });
        return;
      }
      response.json(await this.tokens(pending.user, pending.sid, pending.nonce));
      return;
    }
    if (body["grant_type"] === "refresh_token") {
      const entry = this.refreshTokens.get(body["refresh_token"] ?? "");
      if (entry === undefined || this.refuseRefresh) {
        response.status(400).json({ error: "invalid_grant" });
        return;
      }
      this.refreshTokens.delete(body["refresh_token"] ?? "");
      response.json(await this.tokens(entry.user, entry.sid, undefined));
      return;
    }
    response.status(400).json({ error: "unsupported_grant_type" });
  }

  /** client_secret_basic: both parts are form-urlencoded before base64 (RFC 6749 section 2.3.1). */
  private validClientAuth(header: string | undefined): boolean {
    if (header?.startsWith("Basic ") !== true) {
      return false;
    }
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    const formDecode = (value: string): string => decodeURIComponent(value.replace(/\+/g, " "));
    return separator > 0 && formDecode(decoded.slice(0, separator)) === this.clientId && formDecode(decoded.slice(separator + 1)) === this.clientSecret;
  }

  private async tokens(user: FakeIdpUser, sid: string, nonce: string | undefined): Promise<Record<string, unknown>> {
    const tamper = this.nextTamper ?? {};
    this.nextTamper = undefined;
    const claims: Record<string, unknown> = { sid, preferred_username: user.preferredUsername, email: user.email, groups: [...user.groups] };
    if (user.emailVerified !== undefined) {
      claims["email_verified"] = user.emailVerified;
    }
    const effectiveNonce = tamper.nonce ?? nonce;
    if (effectiveNonce !== undefined) {
      claims["nonce"] = effectiveNonce;
    }
    const idToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: KEY_ID })
      .setSubject(user.sub)
      .setIssuer(tamper.issuer ?? this.issuer)
      .setAudience(tamper.audience ?? this.clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(tamper.foreignKey === true ? this.foreignKey : this.privateKey);
    const accessToken = randomBytes(16).toString("hex");
    const refreshToken = randomBytes(16).toString("hex");
    this.accessTokens.set(accessToken, user);
    this.refreshTokens.set(refreshToken, { user, sid });
    return { access_token: accessToken, token_type: "Bearer", expires_in: 300, id_token: idToken, refresh_token: refreshToken };
  }
}
