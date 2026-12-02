/**
 * Purpose: Linking a first single sign-on to a local account through an emailed confirmation, when the provider
 *          can't vouch for the email address itself.
 * Responsibilities: At a first sign-in whose email the provider doesn't mark verified, if linking by email is on and
 *                   exactly one local account has that address confirmed in Calomir: hold the sign-in (encrypted,
 *                   tied to this browser by a cookie) and email a link to that confirmed address. Opening the link in
 *                   the same browser links the accounts and signs in; "continue as a new user" finishes the sign-in
 *                   the usual way instead.
 * Public APIs: OidcEmailLinkService, LinkOffer, LinkedSignIn
 * Dependencies: @nestjs/common, node:crypto, zod, ../../email, ../../secrets/secret-vault, ../session-service,
 *               ./idp-account-sync, ./oidc-provider.service
 * Notes: Safe because the link goes to an address the local account's owner already proved they receive mail at,
 *        and it only works in the browser that signed in, within 30 minutes, once. The provider's tokens wait
 *        encrypted with the vault. Linking hands the account to the provider, as linking by verified email does.
 */
import { createHash, randomBytes } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { z } from "zod";
import type { OidcProvider } from "../../db/entities/index.js";
import { EmailService } from "../../email/email.service.js";
import { EmailTokenService } from "../../email/email-tokens.js";
import { VerificationFailedError } from "../../errors/app-errors.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import { SessionService, type SessionClientInfo } from "../session-service.js";
import { IdpAccountSync } from "./idp-account-sync.js";
import type { IdentityClaims } from "./oidc-claims.js";
import { OidcProviderService } from "./oidc-provider.service.js";

const payloadSchema = z.object({
  providerId: z.uuid(),
  slug: z.string(),
  returnTo: z.string(),
  claims: z.object({
    subject: z.string(), username: z.string(), displayName: z.string(), email: z.string().optional(), emailVerified: z.boolean(), groups: z.array(z.string()),
  }),
  sid: z.string().optional(),
  refreshToken: z.string().optional(),
  idToken: z.string().optional(),
});
type Payload = z.infer<typeof payloadSchema>;

export interface LinkOffer {
  /** The cookie value tying the pending link to this browser. */
  readonly binding: string;
  /** The address the link went to, partly hidden ("a***@example.com"). */
  readonly maskedEmail: string;
}

export interface LinkedSignIn {
  readonly sessionToken: string;
  readonly userId: string;
  readonly username: string;
  readonly providerSlug: string;
  readonly returnTo: string;
  /** True when an existing local account was linked; false for "continue as a new user". */
  readonly linked: boolean;
  readonly created: boolean;
}

const sha256 = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");
const context = (bindingHash: string): string => `oidc.link:${bindingHash}`;

function mask(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}***@${domain}`;
}

@Injectable()
export class OidcEmailLinkService {
  private readonly logger = new Logger(OidcEmailLinkService.name);

  public constructor(
    @Inject(IdpAccountSync) private readonly accounts: IdpAccountSync,
    @Inject(EmailTokenService) private readonly tokens: EmailTokenService,
    @Inject(EmailService) private readonly email: EmailService,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(OidcProviderService) private readonly providers: OidcProviderService,
  ) {}

  /** Holds the sign-in and emails a link, if this first sign-in qualifies; otherwise undefined (sign in as usual). */
  public async offer(provider: OidcProvider, slug: string, claims: IdentityClaims, tokens: { readonly sid?: string | undefined; readonly refreshToken?: string | undefined; readonly idToken?: string | undefined }, returnTo: string): Promise<LinkOffer | undefined> {
    const candidate = await this.accounts.emailLinkCandidate(provider, claims);
    if (candidate?.email == null || !(await this.email.configured())) {
      return undefined;
    }
    const binding = randomBytes(32).toString("base64url");
    const bindingHash = sha256(binding);
    const payload: Payload = {
      providerId: provider.id, slug, returnTo, claims: { ...claims, groups: [...claims.groups] },
      ...(tokens.sid === undefined ? {} : { sid: tokens.sid }),
      ...(tokens.refreshToken === undefined ? {} : { refreshToken: tokens.refreshToken }),
      ...(tokens.idToken === undefined ? {} : { idToken: tokens.idToken }),
    };
    const token = await this.tokens.issue(candidate.id, "link", candidate.email, { bindingHash, payloadCiphertext: this.vault.encrypt(JSON.stringify(payload), context(bindingHash)) });
    try {
      await this.email.send("link", { id: candidate.id, displayName: candidate.displayName, email: candidate.email }, { link: { path: "/link-account/confirm", token }, provider: provider.displayName });
    } catch (error: unknown) {
      // No link can arrive, so sign in as usual rather than leave the person waiting.
      this.logger.warn(`The account link email couldn't be sent: ${error instanceof Error ? error.message : "unknown error"}`);
      await this.tokens.takeByBinding(bindingHash);
      return undefined;
    }
    return { binding, maskedEmail: mask(candidate.email) };
  }

  /** The emailed link, opened in the browser that signed in: links the accounts and signs in. */
  public async confirm(token: string, binding: string | undefined, client: SessionClientInfo): Promise<LinkedSignIn> {
    const row = await this.tokens.peek(token, "link");
    if (row === null || binding === undefined || row.bindingHash !== sha256(binding) || row.payloadCiphertext == null) {
      throw new VerificationFailedError("Open the link in the browser you signed in with, within 30 minutes. Or sign in again.");
    }
    await this.tokens.redeem(token, "link");
    const payload = this.payload(row.payloadCiphertext, sha256(binding));
    const provider = await this.providers.findById(payload.providerId);
    const user = await this.accounts.linkConfirmed(row.user, provider, payload.claims);
    return { ...(await this.session(user.id, payload, client)), userId: user.id, username: user.username, linked: true, created: false };
  }

  /** "Continue as a new user": finishes the held sign-in the usual way (a new account, since nothing links it). */
  public async continueAsNew(binding: string | undefined, client: SessionClientInfo): Promise<LinkedSignIn> {
    const row = binding === undefined ? null : await this.tokens.takeByBinding(sha256(binding));
    if (row?.payloadCiphertext == null || row.bindingHash == null) {
      throw new VerificationFailedError("This sign-in expired. Sign in again.");
    }
    const payload = this.payload(row.payloadCiphertext, row.bindingHash);
    const provider = await this.providers.findById(payload.providerId);
    const synced = await this.accounts.signIn(provider, payload.claims);
    return { ...(await this.session(synced.user.id, payload, client)), userId: synced.user.id, username: synced.user.username, linked: false, created: synced.created };
  }

  private payload(ciphertext: string, bindingHash: string): Payload & { readonly claims: IdentityClaims } {
    const parsed = payloadSchema.parse(JSON.parse(this.vault.decrypt(ciphertext, context(bindingHash))));
    return { ...parsed, claims: { ...parsed.claims, email: parsed.claims.email } };
  }

  private async session(userId: string, payload: Payload, client: SessionClientInfo): Promise<{ sessionToken: string; providerSlug: string; returnTo: string }> {
    const sessionToken = await this.sessions.create(userId, client, {
      method: "oidc",
      oidc: { providerId: payload.providerId, subject: payload.claims.subject, idpSessionId: payload.sid, refreshToken: payload.refreshToken, idToken: payload.idToken },
    });
    return { sessionToken, providerSlug: payload.slug, returnTo: payload.returnTo };
  }
}
