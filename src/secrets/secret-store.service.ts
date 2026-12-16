/**
 * Purpose: The named secrets (API keys, logins and templated addresses) Calomir holds for widgets.
 * Responsibilities: List secrets without values; create, update (values optional, write-only) and delete them (not
 *                   while a widget uses one); and give the outbound call path a credential only for a request going
 *                   from one of the secret's listed addresses, and only of the pair (service and type) it needs.
 * Public APIs: SecretStoreService, SecretView, SecretChoice, SecretNeed, originOf, secretCreateSchema, secretUpdateSchema
 *              (assertUsable and choices serve widget configuration; credentialFor serves only the call path)
 * Dependencies: @nestjs/common, ../db, ./secret-vault, ./secret-schemas, ./credential-codec, ../widgets/host/service-credentials
 * Notes: Values are encrypted with the vault (context "secret:<id>") and never returned, logged or audited
 *        (credential-codec says how each type is stored). A template's list is plain, for choosing from. Allowed origins bind each secret to where it may go: whoever
 *        configures a widget can point it at a secret but can't send that secret anywhere else. Listed addresses
 *        are where a widget starts: a service's base address it adds its declared paths to, or the full address it
 *        reads as it is. A service's address must be exactly one of them. A template may only go to its own
 *        address's origin. Only secrets.manage changes values and origins.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Secret, Widget } from "../db/entities/index.js";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "../errors/app-errors.js";
import type { Credential } from "../widgets/host/service-credentials.js";
import type { StoredSecretType as SecretType } from "../widgets/host/service-kinds.js";
import { decodeCredential, encodeCredential } from "./credential-codec.js";
import { allowsAddress, allowsUnder, baseAddressOf, originOf, type SecretCreate, type SecretUpdate } from "./secret-schemas.js";
import { SecretVault } from "./secret-vault.js";

export { allowsAddress, baseAddressOf, originOf, secretCreateSchema, secretUpdateSchema } from "./secret-schemas.js";

export interface SecretView {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  /** The service it's for ("sonarr"). */
  readonly service: string;
  readonly description: string;
  readonly allowedOrigins: readonly string[];
  /** A template's list field values, which entries choose from; null otherwise. */
  readonly choices: readonly string[] | null;
  /** Titles of widgets whose service entries reference it. */
  readonly usedBy: readonly string[];
}

/** What the widget editor sees to choose a secret: never a value. */
export interface SecretChoice {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  readonly service: string;
  readonly allowedOrigins: readonly string[];
  readonly choices: readonly string[] | null;
}

/** What a service entry needs from its secret: its pair, and (a template with a list) the value it chose. */
export interface SecretNeed {
  readonly type: SecretType;
  readonly service: string;
  readonly choice?: string | undefined;
}

const TYPE_NAMES: Readonly<Record<SecretType, string>> = { key: "an API key or token", login: "a username and password", template: "an address" };

function typeOf(secret: Secret): SecretType {
  const stored = String(secret.type);
  return stored === "login" || stored === "template" ? stored : "key";
}

@Injectable()
export class SecretStoreService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  public async list(): Promise<SecretView[]> {
    const secrets = await this.database.fork().find(Secret, {}, { orderBy: { name: "asc" } });
    const usage = await this.usage();
    return secrets.map((secret) => ({ ...SecretStoreService.choiceOf(secret), description: secret.description, usedBy: usage.get(secret.id) ?? [] }));
  }

  /** Saves a new secret (its test was checked by the caller). A template goes only to its own origin; a key or login to the addresses it lists. */
  public async create(input: SecretCreate): Promise<string> {
    const em = this.database.fork();
    await this.assertNameFree(input.name, undefined);
    const id = randomUUID();
    const encoded = encodeCredential(input.credential);
    const allowedOrigins = encoded.origin !== null ? [encoded.origin] : [...new Set(input.allowedOrigins ?? SecretStoreService.noAddresses())];
    await em.insert(Secret, {
      id, name: input.name, description: input.description, type: input.credential.type, service: input.service, choices: encoded.choices,
      valueCipher: this.vault.encrypt(encoded.plain, SecretStoreService.context(id)), allowedOrigins, createdAt: new Date(), updatedAt: new Date(),
    });
    return id;
  }

  public async update(id: string, input: SecretUpdate): Promise<{ readonly valueChanged: boolean; readonly originsChanged: boolean; readonly allowedOrigins: readonly string[] }> {
    const em = this.database.fork();
    const secret = await em.findOne(Secret, { id });
    if (secret === null) {
      throw new NotFoundError("Secret not found.");
    }
    if (typeOf(secret) !== input.type) {
      throw new InvalidInputError(`This secret is ${TYPE_NAMES[typeOf(secret)]}; its type can't change.`, [], [{ path: "type", code: "invalid" }]);
    }
    await this.assertNameFree(input.name, id);
    const encoded = input.credential === undefined ? undefined : encodeCredential(input.credential);
    // A template keeps its own origin (its new address's, if it has one); a key or login takes the addresses sent.
    const nextOrigins = input.type === "template" ? (encoded?.origin === undefined || encoded.origin === null ? secret.allowedOrigins : [encoded.origin])
      : [...new Set(input.allowedOrigins ?? SecretStoreService.noAddresses())];
    const originsChanged = nextOrigins.join(" ") !== secret.allowedOrigins.join(" ");
    secret.name = input.name;
    secret.description = input.description;
    secret.allowedOrigins = nextOrigins;
    if (encoded !== undefined) {
      secret.valueCipher = this.vault.encrypt(encoded.plain, SecretStoreService.context(id));
      secret.choices = encoded.choices;
      secret.type = input.type;
    }
    secret.updatedAt = new Date();
    await em.flush();
    return { valueChanged: encoded !== undefined, originsChanged, allowedOrigins: nextOrigins };
  }

  public async delete(id: string): Promise<void> {
    const users = (await this.usage()).get(id) ?? [];
    if (users.length > 0) {
      throw new ConflictError(`It's used by ${users.map((title) => `"${title}"`).join(", ")}. Change those widgets first.`);
    }
    if ((await this.database.fork().nativeDelete(Secret, { id })) === 0) {
      throw new NotFoundError("Secret not found.");
    }
  }

  /** For the outbound call path only: the credential, if `targetUrl` is on its allowed origins and it's the pair needed. */
  /**
   * Whether the secret may follow `url`, an address a service handed out (a playlist's segment): under one of its
   * listed addresses, or for an address secret, on its own sites.
   */
  public async allowsUnder(id: string, url: string): Promise<boolean> {
    const secret = await this.database.fork().findOne(Secret, { id });
    if (secret === null) {
      return false;
    }
    return typeOf(secret) === "template" ? secret.allowedOrigins.includes(originOf(url)) : allowsUnder(secret.allowedOrigins, url);
  }

  public async credentialFor(id: string, targetUrl: string, need: SecretNeed): Promise<Credential> {
    const secret = await this.database.fork().findOne(Secret, { id }, { populate: ["valueCipher"] });
    if (secret === null) {
      throw new NotFoundError("The widget's secret no longer exists.");
    }
    SecretStoreService.assertFits(secret, targetUrl, need, "Add that address to the secret's allowed addresses (Settings → Widgets → Secrets).");
    return decodeCredential(typeOf(secret), this.vault.decrypt(secret.valueCipher, SecretStoreService.context(id)), secret.choices ?? null, need.choice, secret.name);
  }

  /** Checks, without decrypting, that a secret exists, is the pair needed and may be sent to `targetUrl` (for saving widget settings). */
  public async assertUsable(id: string, targetUrl: string, need: SecretNeed): Promise<void> {
    const secret = await this.database.fork().findOne(Secret, { id });
    if (secret === null) {
      throw new NotFoundError("A chosen secret doesn't exist.");
    }
    SecretStoreService.assertFits(secret, targetUrl, need, "Someone with Manage secrets can add that address to it.");
    const choices = secret.choices ?? null;
    if (choices !== null && (need.choice === undefined || !choices.includes(need.choice))) {
      throw new InvalidInputError(`Choose one of the values listed in the secret "${secret.name}".`, [], [{ path: "choice", code: "invalid" }]);
    }
  }

  /** Names, pairs, allowed origins and lists only, for choosing a secret when configuring a widget. */
  public async choices(): Promise<SecretChoice[]> {
    const secrets = await this.database.fork().find(Secret, {}, { orderBy: { name: "asc" } });
    return secrets.map((secret) => SecretStoreService.choiceOf(secret));
  }

  private static choiceOf(secret: Secret): SecretChoice {
    return { id: secret.id, name: secret.name, type: typeOf(secret), service: secret.service, allowedOrigins: secret.allowedOrigins, choices: secret.choices ?? null };
  }

  private static noAddresses(): never {
    throw new InvalidInputError("Add at least one address this secret may be sent to.", [], [{ path: "allowedOrigins", code: "too_small", limit: 1 }]);
  }

  private static assertFits(secret: Secret, targetUrl: string, need: SecretNeed, remedy: string): void {
    const type = typeOf(secret);
    if (type !== need.type) {
      throw new ForbiddenError(`The secret "${secret.name}" is ${TYPE_NAMES[type]}, but this service needs ${TYPE_NAMES[need.type]}.`);
    }
    if (secret.service !== need.service) {
      throw new ForbiddenError(`The secret "${secret.name}" is for ${secret.service}, not ${need.service}.`);
    }
    // A template is fetched from its own site; a key or login goes only to one of its listed addresses.
    const fits = type === "template" ? secret.allowedOrigins.includes(originOf(targetUrl)) : allowsAddress(secret.allowedOrigins, targetUrl);
    if (!fits) {
      throw new ForbiddenError(`The secret "${secret.name}" may not be sent to ${type === "template" ? originOf(targetUrl) : baseAddressOf(targetUrl)}. ${remedy}`);
    }
  }

  private async assertNameFree(secretName: string, exceptId: string | undefined): Promise<void> {
    const existing = await this.database.fork().findOne(Secret, { name: secretName });
    if (existing !== null && existing.id !== exceptId) {
      throw new ConflictError(`There's already a secret called "${secretName}".`, [{ path: "name", code: "duplicate" }]);
    }
  }

  /** Secret id → titles of widgets whose settings reference it (any object with a secretId). */
  private async usage(): Promise<Map<string, string[]>> {
    const usage = new Map<string, string[]>();
    const visit = (value: unknown, title: string): void => {
      if (Array.isArray(value)) {
        value.forEach((item) => { visit(item, title); });
      } else if (typeof value === "object" && value !== null) {
        const secretId: unknown = (value as Record<string, unknown>)["secretId"];
        if (typeof secretId === "string") {
          usage.set(secretId, [...new Set([...(usage.get(secretId) ?? []), title])]);
        }
        Object.values(value).forEach((item) => { visit(item, title); });
      }
    };
    for (const widget of await this.database.fork().find(Widget, {})) {
      visit(widget.settings, widget.title);
    }
    return usage;
  }

  private static context(id: string): string {
    return `secret:${id}`;
  }
}
