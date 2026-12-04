/**
 * Purpose: MikroORM entity for a gemstone repository: one an administrator added, or one Calomir suggests.
 * Responsibilities: Define calomir_repository: the publisher's repository id and the index address and public key,
 *                   all pinned when it was added; whether it's enabled; the exact bytes and signature of the last
 *                   index that passed every check (and its updatedAt, against rollback); and the last fetch's result.
 * Public APIs: Repository, RepositorySchema
 * Dependencies: @mikro-orm/core defineEntity, ./large-blob.type
 * Notes: Rows are read and written through MikroOrmRepoStore (@diademwom/repo-client's RepoStore), which
 *        verifies the stored index against the pinned key again whenever it's loaded. A suggested repository
 *        (seeded at setup, see default-repositories.ts) has no index yet: it's disabled, the store hides it from
 *        the client, and enabling it adds it like an admin would. lastError is a RepoFailure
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
    /** A disabled repository is never fetched and offers nothing. */
    enabled: p.boolean().default(true),
    /** The exact bytes of the accepted index.json (up to 1 MiB, so longblob on MariaDB); null until first fetched. */
    indexBytes: p.blob().type(LargeBlobType).nullable(),
    indexSignature: p.string().length(128).nullable(),
    indexUpdatedAt: p.datetime().nullable(),
    checkedAt: p.datetime().nullable(),
    lastError: p.string().length(32).nullable(),
    addedBy: p.uuid().nullable(),
    addedAt: p.datetime(),
  },
});

export class Repository extends RepositorySchema.class {}
RepositorySchema.setClass(Repository);
