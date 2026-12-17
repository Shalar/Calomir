/**
 * Purpose: People's own sign-ins to a widget's services, for services whose manifest says each person signs in
 *          themselves (`userSignIn`): there's no shared secret, so a person's calls go out as them or not at all.
 * Responsibilities: Which of a widget's services a person has signed in to; save a sign-in (encrypted; the caller
 *                   tests it first) and who the service said they are, remove one, and give the call path a person's
 *                   credential for a service entry. Keep each credential to the address it was made for: erase it (and
 *                   mark it moved) when its entry's address changes, and count people's sign-ins for the admin.
 * Public APIs: signInAddress, SignInState, UserSignInsService, signInSource
 * Dependencies: @nestjs/common, ../../db, ../../errors/app-errors, ../../secrets/secret-vault,
 *               ../../secrets/credential-codec, ./service-credentials
 * Notes: Credentials are encrypted with the vault (context "sign-in:<id>") and never returned. The person comes from
 *        the session only. Saving again replaces the sign-in (a new id, so the old ciphertext can't be reused).
 *        An admin can point an entry anywhere, but people's credentials never follow: only a new sign-in, at the new
 *        address, is used there.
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

/** A sign-in's address as it's kept and compared: origin and path, without a trailing slash. */
export function signInAddress(url: string): string {
  try {
    const parsed = new URL(url.trim());
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return url.trim();
  }
}

/** A person's sign-in to an entry: usable, or erased because the entry's address changed. */
export type SignInState = "done" | "moved";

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

  /** The person's sign-ins to a widget's entries (given with their current addresses): usable, or moved. */
  public async signedIn(widgetId: string, userId: string, addresses: ReadonlyMap<string, string>): Promise<Map<string, SignInState>> {
    const em = this.database.fork();
    const states = new Map<string, SignInState>();
    for (const row of await em.find(WidgetSignIn, { widget: widgetId, user: userId }, { fields: ["id", "serviceEntry", "address", "moved"] })) {
      const url = addresses.get(row.serviceEntry);
      if (url !== undefined) {
        states.set(row.serviceEntry, await UserSignInsService.usable(em, row, url) ? "done" : "moved");
      }
    }
    return states;
  }

  /**
   * Whether a row's credential may go to `url`: only the address it was made for. One made before addresses were kept
   * is bound to the address it's used at now; one for another address is erased and marked moved.
   */
  private static async usable(em: ReturnType<DatabaseHandle["fork"]>, row: Pick<WidgetSignIn, "id" | "address" | "moved">, url: string): Promise<boolean> {
    if (row.moved) {
      return false;
    }
    const address = signInAddress(url);
    if (row.address == null) {
      await em.nativeUpdate(WidgetSignIn, { id: row.id }, { address });
      return true;
    }
    if (row.address !== address) {
      await em.nativeUpdate(WidgetSignIn, { id: row.id }, { secretCipher: "", moved: true });
      return false;
    }
    return true;
  }

  /**
   * After an admin saves a widget's services: sign-ins to entries that are gone are removed, and those to entries
   * whose address changed are erased and marked moved (their people sign in again, at the new address).
   */
  public async entriesChanged(widgetId: string, before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): Promise<void> {
    const em = this.database.fork();
    for (const [entryId, url] of before) {
      const now = after.get(entryId);
      if (now === undefined) {
        await em.nativeDelete(WidgetSignIn, { widget: widgetId, serviceEntry: entryId });
      } else if (signInAddress(now) !== signInAddress(url)) {
        await em.nativeUpdate(WidgetSignIn, { widget: widgetId, serviceEntry: entryId, moved: false }, { secretCipher: "", moved: true });
      }
    }
  }

  /** How many people are signed in (usably) to each entry of each widget, for the admin: widget id → entry id → count. */
  public async counts(): Promise<Map<string, Record<string, number>>> {
    const counts = new Map<string, Record<string, number>>();
    for (const row of await this.database.fork().find(WidgetSignIn, { moved: false }, { fields: ["widget", "serviceEntry"] })) {
      const entries = counts.get(row.widget) ?? {};
      entries[row.serviceEntry] = (entries[row.serviceEntry] ?? 0) + 1;
      counts.set(row.widget, entries);
    }
    return counts;
  }

  /**
   * Saves (or replaces) the person's sign-in to one service entry: only after it passed its test. With `oauth`, the
   * key is an OAuth access token, kept with its refresh token and expiry.
   */
  public async save(widgetId: string, userId: string, entryId: string, url: string, credential: CredentialInput & { readonly type: "key" | "login" }, oauth?: Omit<OAuthTokens, "accessToken">): Promise<void> {
    const id = randomUUID();
    const plain = oauth === undefined || credential.type !== "key" ? encodeCredential(credential).plain : JSON.stringify({ access: credential.value, refresh: oauth.refreshToken ?? null, expiresAt: oauth.expiresAt ?? null });
    const cipher = this.vault.encrypt(plain, UserSignInsService.context(id));
    await this.database.fork().transactional(async (em) => {
      await em.nativeDelete(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId });
      await em.insert(WidgetSignIn, { id, widget: widgetId, user: userId, serviceEntry: entryId, secretType: oauth === undefined ? credential.type : "oauth", secretCipher: cipher, address: signInAddress(url), moved: false, accountId: null, createdAt: new Date(), lastUsedAt: null });
    });
  }

  /** A person's OAuth tokens for a service entry at `url` (to use, or refresh first), or undefined if they haven't signed in there. */
  public async oauthTokensFor(widgetId: string, userId: string, entryId: string, url: string): Promise<OAuthTokens | undefined> {
    const em = this.database.fork();
    const row = await em.findOne(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId, secretType: "oauth" }, { populate: ["secretCipher"] });
    if (row === null || !await UserSignInsService.usable(em, row, url)) {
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

  /**
   * For the call path only: the person's credential for a service entry at `url` (and a note of its use, at most
   * hourly); undefined when they haven't signed in, or signed in at another address.
   */
  public async credentialFor(widgetId: string, userId: string, entryId: string, url: string): Promise<Credential | undefined> {
    const em = this.database.fork();
    const row = await em.findOne(WidgetSignIn, { widget: widgetId, user: userId, serviceEntry: entryId }, { populate: ["secretCipher"] });
    if (row === null || !await UserSignInsService.usable(em, row, url)) {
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
