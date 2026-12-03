/**
 * Purpose: The named secrets (API keys) Calomir holds for widgets.
 * Responsibilities: List secrets without values; create, update (value optional, write-only) and delete them (not
 *                   while a widget uses one); and give the outbound call path a value only for a request going to one
 *                   of the secret's allowed origins.
 * Public APIs: SecretStoreService, SecretView, secretCreateSchema, secretUpdateSchema, originOf (assertUsable and
 *              choices serve widget configuration; valueFor serves only the outbound call path)
 * Dependencies: @nestjs/common, zod, ../db, ./secret-vault
 * Notes: Values are encrypted with the vault (context "secret:<id>") and never returned, logged or audited.
 *        Allowed origins bind each secret to where it may go: whoever configures a widget can point it at a secret
 *        but can't send that secret anywhere else. Only secrets.manage changes values and origins.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { DatabaseHandle } from "../db/database-handle.js";
import { Secret, Widget } from "../db/entities/index.js";
import { ConflictError, ForbiddenError, NotFoundError } from "../errors/app-errors.js";
import { SecretVault } from "./secret-vault.js";

/** "scheme://host[:port]" for a URL, lowercased, default ports dropped. */
export function originOf(url: string): string {
  return new URL(url).origin;
}

const origin = z.string().trim().max(500)
  .refine((value) => { try { const url = new URL(value); return (url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === "" && (url.pathname === "/" || url.pathname === "") && url.search === "" && url.hash === ""; } catch { return false; } }, "Enter an origin like http://sonarr.lan:8989 (scheme, host and port; no path).")
  .transform((value) => originOf(value));
const name = z.string().trim().min(1).max(128);
const description = z.string().trim().max(500);
const value = z.string().min(1, "Enter the value.").max(4096);
const origins = z.array(origin).min(1, "Add at least one address this secret may be sent to.").max(20);

export const secretCreateSchema = z.object({ name, description: description.default(""), value, allowedOrigins: origins }).strict();
export const secretUpdateSchema = z.object({ name, description, allowedOrigins: origins, value: value.optional() }).strict();

export interface SecretView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly allowedOrigins: readonly string[];
  /** Titles of widgets whose service entries reference it. */
  readonly usedBy: readonly string[];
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
    return secrets.map((secret) => ({ id: secret.id, name: secret.name, description: secret.description, allowedOrigins: secret.allowedOrigins, usedBy: usage.get(secret.id) ?? [] }));
  }

  public async create(input: z.infer<typeof secretCreateSchema>): Promise<string> {
    const em = this.database.fork();
    await this.assertNameFree(input.name, undefined);
    const id = randomUUID();
    await em.insert(Secret, {
      id, name: input.name, description: input.description, valueCipher: this.vault.encrypt(input.value, SecretStoreService.context(id)),
      allowedOrigins: [...new Set(input.allowedOrigins)], createdAt: new Date(), updatedAt: new Date(),
    });
    return id;
  }

  public async update(id: string, input: z.infer<typeof secretUpdateSchema>): Promise<{ readonly valueChanged: boolean; readonly originsChanged: boolean }> {
    const em = this.database.fork();
    const secret = await em.findOne(Secret, { id });
    if (secret === null) {
      throw new NotFoundError("Secret not found.");
    }
    await this.assertNameFree(input.name, id);
    const nextOrigins = [...new Set(input.allowedOrigins)];
    const originsChanged = nextOrigins.join(" ") !== secret.allowedOrigins.join(" ");
    secret.name = input.name;
    secret.description = input.description;
    secret.allowedOrigins = nextOrigins;
    if (input.value !== undefined) {
      secret.valueCipher = this.vault.encrypt(input.value, SecretStoreService.context(id));
    }
    secret.updatedAt = new Date();
    await em.flush();
    return { valueChanged: input.value !== undefined, originsChanged };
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

  /** For the outbound call path only: the value, if `targetUrl` is on one of the secret's allowed origins. */
  public async valueFor(id: string, targetUrl: string): Promise<string> {
    const secret = await this.database.fork().findOne(Secret, { id }, { populate: ["valueCipher"] });
    if (secret === null) {
      throw new NotFoundError("The widget's secret no longer exists.");
    }
    if (!secret.allowedOrigins.includes(originOf(targetUrl))) {
      throw new ForbiddenError(`The secret "${secret.name}" may not be sent to ${originOf(targetUrl)}. Add that address to the secret's allowed addresses (Settings → Widgets → Secrets).`);
    }
    return this.vault.decrypt(secret.valueCipher, SecretStoreService.context(id));
  }

  /** Checks, without decrypting, that a secret exists and may be sent to `targetUrl` (for saving widget settings). */
  public async assertUsable(id: string, targetUrl: string): Promise<void> {
    const secret = await this.database.fork().findOne(Secret, { id });
    if (secret === null) {
      throw new NotFoundError("A chosen secret doesn't exist.");
    }
    if (!secret.allowedOrigins.includes(originOf(targetUrl))) {
      throw new ForbiddenError(`The secret "${secret.name}" may not be sent to ${originOf(targetUrl)}. Someone with Manage secrets can add that address to it.`);
    }
  }

  /** Names and allowed origins only, for choosing a secret when configuring a widget. */
  public async choices(): Promise<{ readonly id: string; readonly name: string; readonly allowedOrigins: readonly string[] }[]> {
    const secrets = await this.database.fork().find(Secret, {}, { orderBy: { name: "asc" } });
    return secrets.map((secret) => ({ id: secret.id, name: secret.name, allowedOrigins: secret.allowedOrigins }));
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
