/**
 * Purpose: MikroORM entity for a package repository an administrator added.
 * Responsibilities: Define calomir_repository: the index address, the public key pinned when it was added, the
 *                   last index that passed every check (and when it was generated, against rollback), and the
 *                   result of the last refresh.
 * Public APIs: Repository, RepositorySchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: The stored index was verified before it was stored, and is validated again whenever it's read.
 *        lastError is a failure code (RepositoryFailure), worded by the interface.
 */
import { defineEntity, p } from "@mikro-orm/core";

export const RepositorySchema = defineEntity({
  name: "Repository",
  tableName: "calomir_repository",
  properties: {
    id: p.uuid().primary(),
    url: p.string().length(500).unique(),
    publicKey: p.string().length(100),
    name: p.string().length(128),
    signedIndex: p.json<unknown>(),
    generatedAt: p.datetime(),
    checkedAt: p.datetime(),
    lastError: p.string().length(32).nullable(),
    addedBy: p.uuid().nullable(),
    addedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class Repository extends RepositorySchema.class {}
RepositorySchema.setClass(Repository);
