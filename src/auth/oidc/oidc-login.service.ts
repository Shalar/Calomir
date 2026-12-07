/**
 * Purpose: Runs an OIDC sign-in: redirect to the provider, then handle its callback.
 * Responsibilities: Refuse OIDC in local mode or for disabled providers; store single-use state with the
 *                   PKCE verifier and nonce; on callback, consume the state, exchange the code (state,
 *                   nonce and PKCE checked by the client), sync the account and open a session (keeping the ID
 *                   token, encrypted, for signing out later). Silent attempts (prompt=none) that the provider declines
 *                   are recognised so the next method can be tried. Builds the provider's sign-out URL.
 * Public APIs: OidcLoginService, OidcCallbackResult
 * Dependencies: ../../db, ./oidc-provider.service, ./idp-account-sync, ./oidc-client, ../session-service,
 *               ../../secrets/secret-vault (the stored PKCE verifier and nonce are encrypted)
 * Notes: returnTo must be a same-site path; anything else becomes "/". The state row is keyed by
 *        sha256(browser binding + state), so only the browser that started the attempt can finish it.
 */
import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { OidcLoginState } from "../../db/entities/index.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import { ForbiddenError, UnauthenticatedError } from "../../errors/app-errors.js";
import { IdentityModeStore } from "../identity-mode.js";
import { SessionService, type SessionClientInfo } from "../session-service.js";
import { IdpAccountSync, type SyncedAccount } from "./idp-account-sync.js";
import { OidcEmailLinkService } from "./oidc-email-link.service.js";
import { OIDC_CLIENT_FACTORY, type OidcClientFactory } from "./oidc-client.js";
import { readIdentityClaims } from "./oidc-claims.js";
import { OidcProviderService } from "./oidc-provider.service.js";

const STATE_LIFETIME_MS = 10 * 60 * 1000;
/** What a provider answers a silent (prompt=none) attempt with when it can't sign the person in without a page. */
const SILENT_DECLINED = new Set(["login_required", "interaction_required", "consent_required", "account_selection_required"]);

/** The sign-in is held: a link went to the local account's confirmed address (OidcEmailLinkService). */
export interface OidcLinkPending {
  readonly kind: "linkPending";
  readonly binding: string;
  readonly maskedEmail: string;
  readonly providerSlug: string;
}

export interface OidcCallbackResult {
  readonly kind: "signedIn";
  readonly token: string;
  readonly userId: string;
  readonly username: string;
  readonly created: boolean;
  readonly linkedByEmail: boolean;
  readonly linkSkipped?: SyncedAccount["linkSkipped"];
  readonly providerSlug: string;
  readonly returnTo: string;
}

@Injectable()
export class OidcLoginService {
  private readonly modes = new IdentityModeStore();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(OidcProviderService) private readonly providers: OidcProviderService,
    @Inject(OIDC_CLIENT_FACTORY) private readonly clients: OidcClientFactory,
    @Inject(IdpAccountSync) private readonly accounts: IdpAccountSync,
    @Inject(OidcEmailLinkService) private readonly emailLinks: OidcEmailLinkService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  public static callbackUri(origin: string, slug: string): string {
    return `${origin}/api/auth/oidc/${encodeURIComponent(slug)}/callback`;
  }

  public static safeReturnTo(value: string | undefined): string {
    return value !== undefined && /^\/(?![/\\])[^\s]*$/.test(value) && value.length <= 512 ? value : "/";
  }

  /** Starts a sign-in. `silent`: ask with prompt=none, so the provider answers without showing a page (or declines). */
  public async start(slug: string, origin: string, returnTo: string | undefined, browserBinding: string, silent = false): Promise<URL> {
    const provider = await this.usableProvider(slug);
    const client = await this.clients.clientFor(this.providers.settingsFor(provider));
    const start = await client.startAuthorization(OidcLoginService.callbackUri(origin, slug), silent ? { prompt: "none" } : {});
    const em = this.database.fork();
    await em.nativeDelete(OidcLoginState, { expiresAt: { $lte: new Date() } });
    const id = OidcLoginService.stateKey(start.state, browserBinding);
    // Encrypted like every other secret: the database alone gives nothing to finish someone's sign-in with.
    await em.insert(OidcLoginState, {
      id,
      provider: provider.id,
      codeVerifier: this.vault.encrypt(start.codeVerifier, `oidc-state:${id}:verifier`),
      nonce: this.vault.encrypt(start.nonce, `oidc-state:${id}:nonce`),
      returnTo: OidcLoginService.safeReturnTo(returnTo),
      silent,
      expiresAt: new Date(Date.now() + STATE_LIFETIME_MS),
    });
    return start.url;
  }

  /**
   * A silent attempt the provider declined because the person has no session there (login_required and the like):
   * consumes the attempt and returns where it was going, so the next method can be tried. Undefined for anything else,
   * which is then handled as a failed sign-in.
   */
  public async silentDeclined(slug: string, callbackUrl: URL, browserBinding: string | undefined): Promise<{ readonly returnTo: string } | undefined> {
    const state = callbackUrl.searchParams.get("state");
    const error = callbackUrl.searchParams.get("error");
    if (state === null || state.length > 512 || error === null || !SILENT_DECLINED.has(error) || browserBinding === undefined) {
      return undefined;
    }
    const em = this.database.fork();
    const id = OidcLoginService.stateKey(state, browserBinding);
    const pending = await em.findOne(OidcLoginState, { id });
    if (pending === null || !pending.silent || pending.expiresAt.getTime() <= Date.now()) {
      return undefined;
    }
    const provider = await this.providers.findBySlug(slug);
    if (pending.provider !== provider.id || (await em.nativeDelete(OidcLoginState, { id })) === 0) {
      return undefined;
    }
    return { returnTo: pending.returnTo };
  }

  /** Where to send the browser to sign out of the provider too (RP-initiated logout), or undefined if it can't. */
  public async endSessionUrl(sessionId: string, origin: string): Promise<URL | undefined> {
    const signOut = await this.sessions.providerSignOutOf(sessionId);
    if (signOut === undefined) {
      return undefined;
    }
    try {
      const provider = await this.providers.findById(signOut.providerId);
      const client = await this.clients.clientFor(this.providers.settingsFor(provider));
      return client.endSessionUrl({ idTokenHint: signOut.idToken, postLogoutRedirectUri: OidcLoginService.postLogoutUri(origin) });
    } catch {
      // The provider is gone or unreachable: sign out of Calomir only.
      return undefined;
    }
  }

  /** Where the provider sends people back after signing them out; register it with the provider. */
  public static postLogoutUri(origin: string): string {
    return `${origin}/signin?signed_out`;
  }

  /** `browserBinding` is the cookie set at start; undefined (cookie missing) can never match a pending attempt. */
  public async complete(slug: string, callbackUrl: URL, browserBinding: string | undefined, client: SessionClientInfo): Promise<OidcCallbackResult | OidcLinkPending> {
    const provider = await this.usableProvider(slug);
    const state = callbackUrl.searchParams.get("state");
    if (state === null || state.length > 512) {
      throw new UnauthenticatedError("The sign-in response has no valid state.");
    }
    if (browserBinding === undefined) {
      throw new UnauthenticatedError("The sign-in attempt wasn't started in this browser. Try again.");
    }
    const em = this.database.fork();
    const id = OidcLoginService.stateKey(state, browserBinding);
    const pending = await em.findOne(OidcLoginState, { id });
    // Single use: delete before talking to the provider, so a replayed callback finds nothing.
    const deleted = await em.nativeDelete(OidcLoginState, { id });
    if (pending === null || deleted === 0 || pending.provider !== provider.id || pending.expiresAt.getTime() <= Date.now()) {
      throw new UnauthenticatedError("The sign-in attempt expired or is unknown. Try again.");
    }
    const oidc = await this.clients.clientFor(this.providers.settingsFor(provider));
    const tokens = await oidc.completeAuthorization(callbackUrl, {
      state, nonce: this.vault.decrypt(pending.nonce, `oidc-state:${id}:nonce`), codeVerifier: this.vault.decrypt(pending.codeVerifier, `oidc-state:${id}:verifier`),
    });
    const subject = String(tokens.idTokenClaims["sub"]);
    const userInfo = await oidc.userInfo(tokens.accessToken, subject).catch(() => ({}));
    const claims = readIdentityClaims({ ...userInfo, ...tokens.idTokenClaims }, provider.usernameClaim, provider.groupsClaim);
    const sid = tokens.idTokenClaims["sid"];
    const offer = await this.emailLinks.offer(provider, slug, claims, { sid: typeof sid === "string" ? sid : undefined, refreshToken: tokens.refreshToken, idToken: tokens.idToken }, pending.returnTo);
    if (offer !== undefined) {
      return { kind: "linkPending", binding: offer.binding, maskedEmail: offer.maskedEmail, providerSlug: slug };
    }
    const synced = await this.accounts.signIn(provider, claims);
    if (synced.linkedByEmail) {
      // The sessions were deleted with the link; this tells open event streams at once.
      await this.sessions.revokeAllFor(synced.user.id);
    }
    const token = await this.sessions.create(synced.user.id, client, {
      method: "oidc",
      oidc: { providerId: provider.id, subject: claims.subject, idpSessionId: typeof sid === "string" ? sid : undefined, refreshToken: tokens.refreshToken, idToken: tokens.idToken },
    });
    return { kind: "signedIn", token, userId: synced.user.id, username: synced.user.username, created: synced.created, linkedByEmail: synced.linkedByEmail,
      ...(synced.linkSkipped === undefined ? {} : { linkSkipped: synced.linkSkipped }), providerSlug: slug, returnTo: pending.returnTo };
  }

  private async usableProvider(slug: string): Promise<Awaited<ReturnType<OidcProviderService["findBySlug"]>>> {
    if ((await this.modes.read(this.database.fork())) === "local") {
      throw new ForbiddenError("Single sign-on is turned off.");
    }
    const provider = await this.providers.findBySlug(slug);
    if (!provider.enabled) {
      throw new ForbiddenError("This sign-in provider is turned off.");
    }
    return provider;
  }

  /** The stored key: only the browser holding the binding cookie can produce it from the state. */
  private static stateKey(state: string, browserBinding: string): string {
    return createHash("sha256").update(`${browserBinding}:${state}`, "utf8").digest("hex");
  }
}
