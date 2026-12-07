/**
 * Purpose: People's own sign-ins to a widget's services, for services whose manifest says each person signs in
 *          themselves (`userSignIn`): there's no shared secret, so a person's calls go out as them or not at all.
 * Responsibilities: Which of a widget's services a person has signed in to; save a sign-in (encrypted; the caller
 *                   tests it first) and who the service said they are, remove one, and give the call path a person's
 *                   credential for a service entry.
 * Public APIs: UserSignInsService, signInSource
 * Dependencies: @nestjs/common, ../../db, ../../errors/app-errors, ../../secrets/secret-vault,
 *               ../../secrets/credential-codec, ./service-credentials
 * Notes: Credentials are encrypted with the vault (context "sign-in:<id>") and never returned. The person comes from
 *        the session only. Saving again replaces the sign-in (a new id, so the old ciphertext can't be reused).
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { WidgetSignIn } from "../../db/entities/index.js";
import { NotFoundError } from "../../errors/app-errors.js";
import { decodeCredential, encodeCredential } from "../../secrets/credential-codec.js";
import type { CredentialInput } from "../../secrets/secret-schemas.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import type { OAuthTokens } from "./oauth.js";
import type { Credential } from "./service-credentials.js";

const TOUCH_EVERY_MS = 60 * 60 * 1000;

/** Where a person's calls to one service entry are keyed (sessions and cached answers): theirs alone. */
export function signInSource(url: string, userId: string, entryId: string): string {
  return `${url}#user:${userId}:${entryId}`;
}

@Injectable()
export class UserSignInsService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  /** The service entries of a widget the person has signed in to. */
  public async signedIn(widgetId: string, userId: string): Promise<Set<string>> {
    const rows = await this.database.fork().find(WidgetSignIn, { widget: widgetId, user: userId }, { fields: ["serviceEntry"] });
    return new Set(rows.map((row) => row.serviceEntry));
  }

  /**
   * Saves (or replaces) the person's sign-in to one service entry: only after it passed its test. With `oauth`, the
   * key is an OAuth access token, kept with its refresh token and expiry.
   */
  public async save(widgetId: string, userId: string, entryId: string, credential: CredentialInput & { readonly type: "key" | "login" }, oauth?: Omit<OAuthTokens, "accessToken">): Promise<void> {
    const id = randomUUID();
    const plain = oauth === undefined || credential.type !== "key" ? encodeCredential(credential).plain : JSON.stringify({ access: credential.value, refresh: oauth.refreshToken ?? null, expiresAt: oauth.expiresAt ?? null });
    const cipher = this.vault.encrypt(plain, UserSignInsService.context(id));
    await this.database.fork().transactional(async (em) => {
      await em.nativeDelete(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId });
      await em.insert(WidgetSignIn, { id, widget: widgetId, user: userId, serviceEntry: entryId, secretType: oauth === undefined ? credential.type : "oauth", secretCipher: cipher, accountId: null, createdAt: new Date(), lastUsedAt: null });
    });
  }

  /** A person's OAuth tokens for a service entry (to use, or refresh first), or undefined if they haven't signed in. */
  public async oauthTokensFor(widgetId: string, userId: string, entryId: string): Promise<OAuthTokens | undefined> {
    const row = await this.database.fork().findOne(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId, secretType: "oauth" }, { populate: ["secretCipher"] });
    if (row === null) {
      return undefined;
    }
    const stored = JSON.parse(this.vault.decrypt(row.secretCipher, UserSignInsService.context(row.id))) as { access?: unknown; refresh?: unknown; expiresAt?: unknown };
    return typeof stored.access !== "string" ? undefined : {
      accessToken: stored.access,
      ...(typeof stored.refresh === "string" ? { refreshToken: stored.refresh } : {}),
      ...(typeof stored.expiresAt === "number" ? { expiresAt: stored.expiresAt } : {}),
    };
  }

  /** Replaces a person's OAuth tokens after a refresh, keeping who they are. */
  public async updateOAuth(widgetId: string, userId: string, entryId: string, tokens: OAuthTokens): Promise<void> {
    const em = this.database.fork();
    const row = await em.findOne(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId, secretType: "oauth" });
    if (row !== null) {
      const plain = JSON.stringify({ access: tokens.accessToken, refresh: tokens.refreshToken ?? null, expiresAt: tokens.expiresAt ?? null });
      await em.nativeUpdate(WidgetSignIn, { id: row.id }, { secretCipher: this.vault.encrypt(plain, UserSignInsService.context(row.id)) });
    }
  }

  /** Removes the person's sign-in; gives the account id its "who am I" found, if any (to remove the links it made). */
  public async remove(widgetId: string, userId: string, entryId: string): Promise<string | undefined> {
    const em = this.database.fork();
    const row = await em.findOne(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId });
    if (row === null) {
      throw new NotFoundError("You aren't signed in to that service.");
    }
    await em.nativeDelete(WidgetSignIn, { id: row.id });
    return row.accountId ?? undefined;
  }

  /** Records who the service said the person is. */
  public async setAccount(widgetId: string, userId: string, entryId: string, accountId: string): Promise<void> {
    await this.database.fork().nativeUpdate(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId }, { accountId });
  }

  /** For the call path only: the person's credential for a service entry (and a note of its use, at most hourly). */
  public async credentialFor(widgetId: string, userId: string, entryId: string): Promise<Credential | undefined> {
    const em = this.database.fork();
    const row = await em.findOne(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId }, { populate: ["secretCipher"] });
    if (row === null) {
      return undefined;
    }
    if (row.lastUsedAt == null || Date.now() - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      await em.nativeUpdate(WidgetSignIn, { id: row.id }, { lastUsedAt: new Date() });
    }
    const plain = this.vault.decrypt(row.secretCipher, UserSignInsService.context(row.id));
    if (row.secretType === "oauth") {
      // OAuth tokens: the access token is the key (OAuthTokensService refreshes it before it runs out).
      const access = (JSON.parse(plain) as { access?: unknown }).access;
      return typeof access === "string" ? { type: "key", value: access } : undefined;
    }
    return decodeCredential(row.secretType === "login" ? "login" : "key", plain, null, undefined, "sign-in");
  }

  private static context(id: string): string {
    return `sign-in:${id}`;
  }
}
