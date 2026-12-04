/**
 * Purpose: People's own sources in widgets (personal services, such as their own calendar feeds).
 * Responsibilities: For their owner: list, add (kind and count checked, the credential encrypted, the address public
 *                   unless the widget's admin allows it) and remove them; for the call path: the owner's active
 *                   sources as service entries and their credentials; for admins: list sources (pseudonyms, never names
 *                   or credentials) and remove one, leaving a notice for its owner.
 * Public APIs: PersonalSourcesService, OwnSource, AdminSourceView, NewOwnSource, PersonalEntry
 * Dependencies: @nestjs/common, @diademwom/icon-resolver/server (HostPolicy), ../../db, ../../errors/app-errors,
 *               ../../secrets/secret-vault, ./pseudonyms, ./service-credentials, ./widget-manifest
 * Notes: Credentials are encrypted with the vault (context "personal:<id>"). Owners and their ids come from the
 *        session only. The address check at saving is for a clear message; the call path checks again on every
 *        connection (public-fetch), so a name that later resolves to a private address still can't be reached.
 */
import { randomUUID } from "node:crypto";
import { HostPolicy } from "@diademwom/icon-resolver/server";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { User, Widget, WidgetPersonalSource } from "../../db/entities/index.js";
import { ConflictError, InvalidInputError, NotFoundError } from "../../errors/app-errors.js";
import { hasControl } from "../../secrets/secret-schemas.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import { numberRepeats, pseudonymFromHash } from "./pseudonyms.js";
import type { Credential } from "./service-credentials.js";
import type { SecretSpec, ServiceEntry } from "./widget-manifest.js";

/** A source as its owner sees it: their own name, and the pseudonym admins see. */
export interface OwnSource {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly origin: string;
  readonly pseudonym: string;
  readonly createdAt: string;
  /** Set when an admin removed it; it then no longer works. */
  readonly removed: boolean;
}

/** A source as admins see it: never its owner's name for it, its address's path or its credential. */
export interface AdminSourceView {
  readonly id: string;
  readonly widgetId: string;
  readonly widgetTitle: string;
  readonly userId: string;
  readonly userName: string;
  readonly kind: string;
  readonly origin: string;
  readonly pseudonym: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

export interface NewOwnSource {
  readonly name: string;
  readonly kind: string;
  /** The service's address (for a private-address kind, the private address itself). */
  readonly url: string;
  readonly value?: string | undefined;
  readonly username?: string | undefined;
  readonly password?: string | undefined;
}

/** A person's own source as the call path uses it. */
export interface PersonalEntry extends ServiceEntry {
  readonly personal: true;
  /** Whether its address must be public (it isn't one of the widget's allowed internal origins). */
  readonly publicOnly: boolean;
}

const TOUCH_EVERY_MS = 60 * 60 * 1000;

@Injectable()
export class PersonalSourcesService {
  private readonly policy = new HostPolicy({ blockPrivate: true });

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  public async list(widgetId: string, userId: string): Promise<OwnSource[]> {
    const rows = await this.database.fork().find(WidgetPersonalSource, { widget: widgetId, user: userId }, { orderBy: { createdAt: "asc" } });
    const pseudonyms = this.pseudonyms(rows);
    return rows.map((row, index) => ({
      id: row.id, name: row.name, kind: row.kind, origin: PersonalSourcesService.originOf(row.url), pseudonym: pseudonyms[index] ?? "",
      createdAt: row.createdAt.toISOString(), removed: row.removedAt != null,
    }));
  }

  /** Adds an own source of an allowed kind, within the widget's maximum. */
  public async add(widget: { readonly id: string; readonly personalOrigins: readonly string[] }, userId: string, spec: SecretSpec, max: number, input: NewOwnSource): Promise<string> {
    const url = PersonalSourcesService.address(spec, input);
    if (!widget.personalOrigins.includes(new URL(url).origin)) {
      const refused = await this.policy.check(new URL(url));
      if (refused !== null) {
        throw new InvalidInputError("Only public addresses can be added here. An admin can allow an internal address for this widget.", [], [{ path: "url", code: "invalid" }]);
      }
    }
    const plain = PersonalSourcesService.credentialText(spec, input);
    const id = randomUUID();
    await this.database.fork().transactional(async (em) => {
      if ((await em.count(WidgetPersonalSource, { widget: widget.id, user: userId, removedAt: null })) >= max) {
        throw new ConflictError(`You can add at most ${String(max)} sources of your own here.`);
      }
      await em.insert(WidgetPersonalSource, {
        id, widget: widget.id, user: userId, name: input.name.trim(), kind: input.kind, url: spec.type === "address" ? new URL(url).origin : url,
        secretType: spec.type === "none" ? null : spec.type, secretCipher: plain === null ? null : this.vault.encrypt(plain, PersonalSourcesService.context(id)),
        createdAt: new Date(), lastUsedAt: null, removedAt: null,
      });
    });
    return id;
  }

  /** The owner removes their source (or dismisses an admin's removal notice). */
  public async remove(widgetId: string, userId: string, id: string): Promise<void> {
    if ((await this.database.fork().nativeDelete(WidgetPersonalSource, { id, widget: widgetId, user: userId })) === 0) {
      throw new NotFoundError("Source not found.");
    }
  }

  /** The widgets in which a user has sources (or removal notices), for "Your sources" on Home. */
  public async widgetsWithSources(userId: string): Promise<Set<string>> {
    return new Set((await this.database.fork().find(WidgetPersonalSource, { user: userId }, { fields: ["widget"] })).map((row) => row.widget));
  }

  /** The owner's working sources in a widget, as service entries. */
  public async entries(widget: { readonly id: string; readonly personalOrigins: readonly string[] }, userId: string): Promise<PersonalEntry[]> {
    const rows = await this.database.fork().find(WidgetPersonalSource, { widget: widget.id, user: userId, removedAt: null }, { orderBy: { createdAt: "asc" } });
    return rows.map((row) => ({
      id: row.id, name: row.name, kind: row.kind, url: row.url, personal: true,
      publicOnly: !widget.personalOrigins.includes(PersonalSourcesService.originOf(row.url)),
    }));
  }

  /** For the call path only: the source's credential, and a note of its use (at most hourly). */
  public async credentialOf(id: string, userId: string): Promise<{ readonly credential: Credential; readonly address?: string }> {
    const em = this.database.fork();
    const row = await em.findOne(WidgetPersonalSource, { id, user: userId, removedAt: null }, { populate: ["secretCipher"] });
    if (row === null) {
      throw new NotFoundError("That source no longer exists.");
    }
    if (row.lastUsedAt == null || Date.now() - row.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      await em.nativeUpdate(WidgetPersonalSource, { id }, { lastUsedAt: new Date() });
    }
    if (row.secretType === null || row.secretCipher == null) {
      return { credential: { type: "none" } };
    }
    const plain = this.vault.decrypt(row.secretCipher, PersonalSourcesService.context(id));
    switch (row.secretType) {
      case "login": {
        const parsed = JSON.parse(plain) as { username?: unknown; password?: unknown };
        return { credential: { type: "login", username: typeof parsed.username === "string" ? parsed.username : "", password: typeof parsed.password === "string" ? parsed.password : "" } };
      }
      case "address":
        return { credential: { type: "address", address: plain } };
      default:
        return { credential: { type: "key", value: plain } };
    }
  }

  /** For admins: working sources, by widget and/or user, under pseudonyms. */
  public async adminList(filter: { readonly widgetId?: string; readonly userId?: string }): Promise<AdminSourceView[]> {
    const em = this.database.fork();
    const rows = await em.find(WidgetPersonalSource, { removedAt: null, ...(filter.widgetId === undefined ? {} : { widget: filter.widgetId }), ...(filter.userId === undefined ? {} : { user: filter.userId }) }, { orderBy: { createdAt: "asc" } });
    const widgets = new Map((await em.find(Widget, { id: { $in: [...new Set(rows.map((row) => row.widget))] } })).map((widget) => [widget.id, widget.title]));
    const users = new Map((await em.find(User, { id: { $in: [...new Set(rows.map((row) => row.user))] } })).map((user) => [user.id, user.displayName]));
    const pseudonyms = await this.pseudonymsByOwner(rows);
    return rows.map((row) => ({
      id: row.id, widgetId: row.widget, widgetTitle: widgets.get(row.widget) ?? "?", userId: row.user, userName: users.get(row.user) ?? "?",
      kind: row.kind, origin: PersonalSourcesService.originOf(row.url), pseudonym: pseudonyms.get(row.id) ?? "",
      createdAt: row.createdAt.toISOString(), lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    }));
  }

  /** For admins: stops a source and wipes its address and credential; its owner sees "Removed by an administrator". */
  public async adminRemove(id: string): Promise<{ readonly widgetId: string; readonly userId: string; readonly pseudonym: string; readonly origin: string }> {
    const em = this.database.fork();
    const row = await em.findOne(WidgetPersonalSource, { id, removedAt: null });
    if (row === null) {
      throw new NotFoundError("Source not found.");
    }
    const pseudonym = (await this.pseudonymsByOwner([row])).get(row.id) ?? "";
    const origin = PersonalSourcesService.originOf(row.url);
    await em.nativeUpdate(WidgetPersonalSource, { id }, { url: "", secretCipher: null, removedAt: new Date() });
    return { widgetId: row.widget, userId: row.user, pseudonym, origin };
  }

  /** Pseudonyms for one owner's list in one widget, in order, repeats numbered. */
  private pseudonyms(rows: readonly WidgetPersonalSource[]): string[] {
    return numberRepeats(rows.map((row) => pseudonymFromHash(this.vault.keyedHash("pseudonym", row.id))));
  }

  /** Pseudonyms numbered within each owner's list in each widget, as the owner sees them. */
  private async pseudonymsByOwner(rows: readonly WidgetPersonalSource[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const owners = new Set(rows.map((row) => `${row.widget}|${row.user}`));
    for (const owner of owners) {
      const [widget = "", user = ""] = owner.split("|");
      const all = await this.database.fork().find(WidgetPersonalSource, { widget, user }, { orderBy: { createdAt: "asc" } });
      this.pseudonyms(all).forEach((name, index) => { const row = all[index]; if (row !== undefined) { result.set(row.id, name); } });
    }
    return result;
  }

  /** The address to store: the service's, or (a private-address kind) the private address, which must be http(s). */
  private static address(spec: SecretSpec, input: NewOwnSource): string {
    const raw = spec.type === "address" ? (input.value ?? input.url) : input.url;
    let url: URL;
    try {
      url = new URL(raw.trim());
    } catch {
      throw new InvalidInputError("Enter an http:// or https:// address.", [], [{ path: spec.type === "address" ? "value" : "url", code: "invalid_url" }]);
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username !== "" || url.password !== "") {
      throw new InvalidInputError("Enter an http:// or https:// address without a user name or password.", [], [{ path: spec.type === "address" ? "value" : "url", code: "invalid_url" }]);
    }
    return spec.type === "address" ? url.href : url.href.replace(/\/+$/, "");
  }

  /** What the vault encrypts for the kind's secret type, or null for a kind that takes none. */
  private static credentialText(spec: SecretSpec, input: NewOwnSource): string | null {
    const clean = (text: string | undefined, path: string): string => {
      if (text === undefined || text === "" || hasControl(text) || text.length > 4096) {
        throw new InvalidInputError("Enter it without line breaks or control characters.", [], [{ path, code: text === undefined || text === "" ? "required" : "invalid" }]);
      }
      return text;
    };
    switch (spec.type) {
      case "none":
        return null;
      case "key":
        return clean(input.value, "value");
      case "login": {
        const username = clean(input.username, "username");
        if (username.includes(":")) {
          throw new InvalidInputError("Usernames can't contain \":\".", [], [{ path: "username", code: "invalid" }]);
        }
        return JSON.stringify({ username, password: clean(input.password, "password") });
      }
      case "address":
        return clean(input.value ?? input.url, "value").trim();
    }
  }

  private static originOf(url: string): string {
    try {
      return new URL(url).origin;
    } catch {
      return "";
    }
  }

  private static context(id: string): string {
    return `personal:${id}`;
  }
}
