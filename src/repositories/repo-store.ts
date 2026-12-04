/**
 * Purpose: @diademwom/repo-client's RepoStore over the calomir_repository table.
 * Responsibilities: List, get, put (insert or replace) and remove repository records, turning the stored index
 *                   bytes and times into the plain strings the client works with and back. Rows without an index
 *                   (suggested repositories nobody has enabled yet) are not the client's: they're left out, and
 *                   replaced when the client adds a repository at the same address.
 * Public APIs: MikroOrmRepoStore
 * Dependencies: @diademwom/repo-client, ../db/database-handle, ../db/entities
 * Notes: The client verifies every stored index against its pinned key when it loads it, so a row changed behind
 *        Calomir's back is listed without packages, never trusted.
 */
import { RepoClientError, type RepoFailure, type RepoRecord, type RepoStore } from "@diademwom/repo-client";
import type { DatabaseHandle } from "../db/database-handle.js";
import { Repository } from "../db/entities/index.js";

export class MikroOrmRepoStore implements RepoStore {
  public constructor(private readonly database: DatabaseHandle) {}

  public async list(): Promise<readonly RepoRecord[]> {
    const rows = await this.database.fork().find(Repository, { indexBytes: { $ne: null } }, { orderBy: { name: "asc" } });
    return rows.flatMap((row) => MikroOrmRepoStore.record(row) ?? []);
  }

  public async get(id: string): Promise<RepoRecord | null> {
    const row = await this.database.fork().findOne(Repository, { id });
    return row === null ? null : MikroOrmRepoStore.record(row);
  }

  public async put(record: RepoRecord): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      const sameId = await em.findOne(Repository, { id: record.id });
      if (sameId !== null && sameId.indexBytes === null && sameId.url !== record.url) {
        throw new RepoClientError("duplicate", `A repository with the id "${record.id}" is already listed.`);
      }
      await em.nativeDelete(Repository, { url: record.url, id: { $ne: record.id }, indexBytes: null });
      await em.upsert(Repository, {
        id: record.id, url: record.url, publicKey: record.publicKey, name: record.name, maintainer: record.maintainer, enabled: record.enabled,
        indexBytes: Buffer.from(record.indexText, "utf8"), indexSignature: record.signature, indexUpdatedAt: new Date(record.updatedAt),
        checkedAt: new Date(record.checkedAt), lastError: record.lastError, addedBy: record.addedBy, addedAt: new Date(record.addedAt),
      });
    });
  }

  public async remove(id: string): Promise<void> {
    await this.database.fork().nativeDelete(Repository, { id });
  }

  /** The client's record for a row, or null for a row without an index (a suggestion not enabled yet). */
  private static record(row: Repository): RepoRecord | null {
    if (row.indexBytes === null || row.indexBytes === undefined || row.indexSignature == null || row.indexUpdatedAt == null || row.checkedAt == null) {
      return null;
    }
    return {
      id: row.id, url: row.url, publicKey: row.publicKey, name: row.name, maintainer: row.maintainer ?? null, enabled: row.enabled,
      indexText: Buffer.from(row.indexBytes).toString("utf8"), signature: row.indexSignature, updatedAt: row.indexUpdatedAt.toISOString(),
      checkedAt: row.checkedAt.toISOString(), lastError: (row.lastError ?? null) as RepoFailure | null, addedAt: row.addedAt.toISOString(), addedBy: row.addedBy ?? null,
    };
  }
}
