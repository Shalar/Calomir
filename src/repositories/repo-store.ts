/**
 * Purpose: @diademwom/repo-client's RepoStore over the calomir_repository table.
 * Responsibilities: List, get, put (insert or replace) and remove repository records, turning the stored index
 *                   bytes and times into the plain strings the client works with and back.
 * Public APIs: MikroOrmRepoStore
 * Dependencies: @diademwom/repo-client (types), ../db/database-handle, ../db/entities
 * Notes: The client verifies every stored index against its pinned key when it loads it, so a row changed behind
 *        Calomir's back is listed without packages, never trusted.
 */
import type { RepoFailure, RepoRecord, RepoStore } from "@diademwom/repo-client";
import type { DatabaseHandle } from "../db/database-handle.js";
import { Repository } from "../db/entities/index.js";

export class MikroOrmRepoStore implements RepoStore {
  public constructor(private readonly database: DatabaseHandle) {}

  public async list(): Promise<readonly RepoRecord[]> {
    const rows = await this.database.fork().find(Repository, {}, { orderBy: { name: "asc" } });
    return rows.map((row) => MikroOrmRepoStore.record(row));
  }

  public async get(id: string): Promise<RepoRecord | null> {
    const row = await this.database.fork().findOne(Repository, { id });
    return row === null ? null : MikroOrmRepoStore.record(row);
  }

  public async put(record: RepoRecord): Promise<void> {
    await this.database.fork().upsert(Repository, {
      id: record.id, url: record.url, publicKey: record.publicKey, name: record.name, maintainer: record.maintainer,
      indexBytes: Buffer.from(record.indexText, "utf8"), indexSignature: record.signature, indexUpdatedAt: new Date(record.updatedAt),
      checkedAt: new Date(record.checkedAt), lastError: record.lastError, addedBy: record.addedBy, addedAt: new Date(record.addedAt),
    });
  }

  public async remove(id: string): Promise<void> {
    await this.database.fork().nativeDelete(Repository, { id });
  }

  private static record(row: Repository): RepoRecord {
    return {
      id: row.id, url: row.url, publicKey: row.publicKey, name: row.name, maintainer: row.maintainer ?? null,
      indexText: Buffer.from(row.indexBytes).toString("utf8"), signature: row.indexSignature, updatedAt: row.indexUpdatedAt.toISOString(),
      checkedAt: row.checkedAt.toISOString(), lastError: (row.lastError ?? null) as RepoFailure | null, addedAt: row.addedAt.toISOString(), addedBy: row.addedBy ?? null,
    };
  }
}
