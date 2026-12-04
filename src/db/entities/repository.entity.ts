/**
 * Purpose: MikroORM entity for a gemstone repository an administrator added.
 * Responsibilities: Define calomir_repository: the publisher's repository id and the index address and public key,
 *                   all pinned when it was added; the exact bytes and signature of the last index that passed every
 *                   check (and its updatedAt, against rollback); and the result of the last refresh.
 * Public APIs: Repository, RepositorySchema
 * Dependencies: @mikro-orm/core defineEntity, ./large-blob.type
 * Notes: Rows are read and written only through MikroOrmRepoStore (@diademwom/repo-client's RepoStore), which
 *        verifies the stored index against the pinned key again whenever it's loaded. lastError is a RepoFailure
 *        code, worded by the interface. sourceRepo on themes and widget packages holds this id.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { LargeBlobType } from "./large-blob.type.js";

export const RepositorySchema = defineEntity({
  name: "Repository",
  tableName: "calomir_repository",
  properties: {
    /** The publisher's repository id (lowercase letters, digits and "-"). */
    id: p.string().length(64).primary(),
    url: p.string().length(500).unique(),
    publicKey: p.string().length(100),
    name: p.string().length(128),
    maintainer: p.string().length(128).nullable(),
    /** The exact bytes of the accepted index.json (up to 1 MiB, so longblob on MariaDB). */
    indexBytes: p.blob().type(LargeBlobType),
    indexSignature: p.string().length(128),
    indexUpdatedAt: p.datetime(),
    checkedAt: p.datetime(),
    lastError: p.string().length(32).nullable(),
    addedBy: p.uuid().nullable(),
    addedAt: p.datetime(),
  },
});

export class Repository extends RepositorySchema.class {}
RepositorySchema.setClass(Repository);
