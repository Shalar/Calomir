/**
 * Purpose: The named secrets (API keys, logins and private addresses) Calomir holds for widgets.
 * Responsibilities: List secrets without values; create, update (values optional, write-only) and delete them (not
 *                   while a widget uses one); and give the outbound call path a credential only for a request going
 *                   from one of the secret's listed addresses, and only of the type the service needs.
 * Public APIs: SecretStoreService, SecretView, SecretChoice, originOf, secretCreateSchema, secretUpdateSchema
 *              (assertUsable and choices serve widget configuration; credentialFor serves only the call path)
 * Dependencies: @nestjs/common, ../db, ./secret-vault, ./secret-schemas, ../widgets/host/service-credentials
 * Notes: Values are encrypted with the vault (context "secret:<id>") and never returned, logged or audited. A login
 *        is stored as JSON ({ username, password }). Allowed origins bind each secret to where it may go: whoever
 *        configures a widget can point it at a secret but can't send that secret anywhere else. Listed addresses
 *        are where a widget starts: a service's base address it adds its declared paths to, or the full address it
 *        reads as it is. A service's address must be exactly one of them. A private address may only go to its own
 *        origin. Only secrets.manage changes values and origins.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../db/database-handle.js";
import { Secret, Widget } from "../db/entities/index.js";
import { ConflictError, ForbiddenError, InvalidInputError, NotFoundError } from "../errors/app-errors.js";
import type { Credential } from "../widgets/host/service-credentials.js";
import type { StoredSecretType as SecretType } from "../widgets/host/widget-manifest.js";
import { allowsAddress, baseAddressOf, originOf, type SecretCreate, type SecretUpdate } from "./secret-schemas.js";
import { SecretVault } from "./secret-vault.js";

export { allowsAddress, baseAddressOf, originOf, secretCreateSchema, secretUpdateSchema } from "./secret-schemas.js";

export interface SecretView {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  readonly description: string;
  readonly allowedOrigins: readonly string[];
  /** Titles of widgets whose service entries reference it. */
  readonly usedBy: readonly string[];
}

/** What the widget editor sees to choose a secret: never a value. */
export interface SecretChoice {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  readonly allowedOrigins: readonly string[];
}

const TYPE_NAMES: Readonly<Record<SecretType, string>> = { key: "an API key or token", login: "a username and password", address: "a private address" };

function typeOf(secret: Secret): SecretType {
  const stored = String(secret.type);
  return stored === "login" ? "login" : stored === "address" ? "address" : "key";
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
    return secrets.map((secret) => ({ id: secret.id, name: secret.name, type: typeOf(secret), description: secret.description, allowedOrigins: secret.allowedOrigins, usedBy: usage.get(secret.id) ?? [] }));
  }

  public async create(input: SecretCreate): Promise<string> {
    const em = this.database.fork();
    await this.assertNameFree(input.name, undefined);
    const id = randomUUID();
    const allowedOrigins = input.type === "address" ? [originOf(input.address)] : [...new Set(input.allowedOrigins)];
    await em.insert(Secret, {
      id, name: input.name, description: input.description, type: input.type, valueCipher: this.vault.encrypt(SecretStoreService.plain(input), SecretStoreService.context(id)),
      allowedOrigins, createdAt: new Date(), updatedAt: new Date(),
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
    let plain: string | undefined;
    let nextOrigins: string[];
    if (input.type === "address") {
      plain = input.address;
      nextOrigins = input.address === undefined ? secret.allowedOrigins : [originOf(input.address)];
    } else {
      plain = input.type === "key" ? input.value : input.username === undefined || input.password === undefined ? undefined : JSON.stringify({ username: input.username, password: input.password });
      nextOrigins = [...new Set(input.allowedOrigins)];
    }
    const originsChanged = nextOrigins.join(" ") !== secret.allowedOrigins.join(" ");
    secret.name = input.name;
    secret.description = input.description;
    secret.allowedOrigins = nextOrigins;
    if (plain !== undefined) {
      secret.valueCipher = this.vault.encrypt(plain, SecretStoreService.context(id));
    }
    secret.updatedAt = new Date();
    await em.flush();
    return { valueChanged: plain !== undefined, originsChanged, allowedOrigins: nextOrigins };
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

  /** For the outbound call path only: the credential, if `targetUrl` is on its allowed origins and it's of `type`. */
  public async credentialFor(id: string, targetUrl: string, type: SecretType): Promise<Credential> {
    const secret = await this.database.fork().findOne(Secret, { id }, { populate: ["valueCipher"] });
    if (secret === null) {
      throw new NotFoundError("The widget's secret no longer exists.");
    }
    SecretStoreService.assertFits(secret, targetUrl, type, "Add that address to the secret's allowed addresses (Settings → Widgets → Secrets).");
    const plain = this.vault.decrypt(secret.valueCipher, SecretStoreService.context(id));
    switch (typeOf(secret)) {
      case "key":
        return { type: "key", value: plain };
      case "address":
        return { type: "address", address: plain };
      case "login": {
        const parsed = JSON.parse(plain) as { username?: unknown; password?: unknown };
        return { type: "login", username: typeof parsed.username === "string" ? parsed.username : "", password: typeof parsed.password === "string" ? parsed.password : "" };
      }
    }
  }

  /** Checks, without decrypting, that a secret exists, is of `type` and may be sent to `targetUrl` (for saving widget settings). */
  public async assertUsable(id: string, targetUrl: string, type: SecretType): Promise<void> {
    const secret = await this.database.fork().findOne(Secret, { id });
    if (secret === null) {
      throw new NotFoundError("A chosen secret doesn't exist.");
    }
    SecretStoreService.assertFits(secret, targetUrl, type, "Someone with Manage secrets can add that address to it.");
  }

  /** Names, types and allowed origins only, for choosing a secret when configuring a widget. */
  public async choices(): Promise<SecretChoice[]> {
    const secrets = await this.database.fork().find(Secret, {}, { orderBy: { name: "asc" } });
    return secrets.map((secret) => ({ id: secret.id, name: secret.name, type: typeOf(secret), allowedOrigins: secret.allowedOrigins }));
  }

  private static assertFits(secret: Secret, targetUrl: string, type: SecretType, remedy: string): void {
    if (typeOf(secret) !== type) {
      throw new ForbiddenError(`The secret "${secret.name}" is ${TYPE_NAMES[typeOf(secret)]}, but this service needs ${TYPE_NAMES[type]}.`);
    }
    // A private address is fetched from its own site; any other secret goes only to one of its listed addresses.
    const fits = type === "address" ? secret.allowedOrigins.includes(originOf(targetUrl)) : allowsAddress(secret.allowedOrigins, targetUrl);
    if (!fits) {
      throw new ForbiddenError(`The secret "${secret.name}" may not be sent to ${type === "address" ? originOf(targetUrl) : baseAddressOf(targetUrl)}. ${remedy}`);
    }
  }

  /** What the vault encrypts for a new secret. */
  private static plain(input: SecretCreate): string {
    switch (input.type) {
      case "key":
        return input.value;
      case "login":
        return JSON.stringify({ username: input.username, password: input.password });
      case "address":
        return input.address;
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
