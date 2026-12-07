/**
 * Purpose: The OAuth apps admins registered for a widget's services (one per service entry).
 * Responsibilities: List them (client ids and whether a secret is set, never the secret), save one (the secret
 *                   encrypted; kept when left out), remove one, and give the sign-in path a client with its secret.
 * Public APIs: OAuthClientsService, OAuthClientView
 * Dependencies: @nestjs/common, ../../db, ../../secrets/secret-vault, ./oauth
 * Notes: The caller checks the client with the provider before saving. The secret never leaves the server except to
 *        the manifest's token and revoke endpoints.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { OAuthClientRow } from "../../db/entities/index.js";
import { SecretVault } from "../../secrets/secret-vault.js";
import type { OAuthClient } from "./oauth.js";

export interface OAuthClientView {
  readonly serviceEntryId: string;
  readonly clientId: string;
  readonly hasSecret: boolean;
}

@Injectable()
export class OAuthClientsService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  public async list(widgetId: string): Promise<OAuthClientView[]> {
    const rows = await this.database.fork().find(OAuthClientRow, { widget: widgetId }, { populate: ["secretCipher"] });
    return rows.map((row) => ({ serviceEntryId: row.serviceEntry, clientId: row.clientId, hasSecret: row.secretCipher != null }));
  }

  /** The client for a service entry, with its secret: for the sign-in path only. */
  public async clientFor(widgetId: string, entryId: string): Promise<OAuthClient | undefined> {
    const row = await this.database.fork().findOne(OAuthClientRow, { widget: widgetId, serviceEntry: entryId }, { populate: ["secretCipher"] });
    if (row === null) {
      return undefined;
    }
    return { clientId: row.clientId, ...(row.secretCipher == null ? {} : { clientSecret: this.vault.decrypt(row.secretCipher, OAuthClientsService.context(row.id)) }) };
  }

  /** Saves a client; `secret` undefined keeps the saved one, null removes it. */
  public async save(widgetId: string, entryId: string, clientId: string, secret: string | null | undefined): Promise<void> {
    const em = this.database.fork();
    const existing = await em.findOne(OAuthClientRow, { widget: widgetId, serviceEntry: entryId }, { populate: ["secretCipher"] });
    const kept = secret === undefined && existing?.secretCipher != null ? this.vault.decrypt(existing.secretCipher, OAuthClientsService.context(existing.id)) : secret ?? null;
    const id = randomUUID();
    await em.transactional(async (tx) => {
      await tx.nativeDelete(OAuthClientRow, { widget: widgetId, serviceEntry: entryId });
      await tx.insert(OAuthClientRow, { id, widget: widgetId, serviceEntry: entryId, clientId, secretCipher: kept === null ? null : this.vault.encrypt(kept, OAuthClientsService.context(id)), createdAt: new Date() });
    });
  }

  public async remove(widgetId: string, entryId: string): Promise<void> {
    await this.database.fork().nativeDelete(OAuthClientRow, { widget: widgetId, serviceEntry: entryId });
  }

  private static context(id: string): string {
    return `oauth-client:${id}`;
  }
}
