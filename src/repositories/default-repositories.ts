/**
 * Purpose: The gemstone repositories a new Calomir lists from the start, disabled.
 * Responsibilities: Describe each (index address, pinned key, id and name) and insert them when the database is
 *                   first set up, inside the first administrator's transaction.
 * Public APIs: DEFAULT_REPOSITORIES, DefaultRepository, seedDefaultRepositories
 * Dependencies: @mikro-orm/core (types), ../db/entities
 * Notes: Seeding contacts nothing: a suggested repository is never fetched until an administrator enables it,
 *        which fetches and checks its index like adding it would. It can be removed like any other.
 */
import type { EntityManager } from "@mikro-orm/core";
import { Repository } from "../db/entities/index.js";

export interface DefaultRepository {
  readonly id: string;
  readonly url: string;
  readonly publicKey: string;
  readonly name: string;
  readonly maintainer: string;
}

export const DEFAULT_REPOSITORIES: readonly DefaultRepository[] = [
  {
    id: "rawn",
    url: "https://diademwom.github.io/Rawn/index.json",
    publicKey: "ed25519:O3JxBO31D5sH0OhAZ0HIMmoBA1hJNdskyinAJGiNG8w=",
    name: "Rawn",
    maintainer: "Shalar",
  },
];

/** Inserts the default repositories, disabled and without an index. Run once, when setup creates the first admin. */
export async function seedDefaultRepositories(em: EntityManager, now: Date): Promise<void> {
  for (const repository of DEFAULT_REPOSITORIES) {
    await em.insert(Repository, {
      ...repository, enabled: false, indexBytes: null, indexSignature: null, indexUpdatedAt: null, checkedAt: null, lastError: null, addedBy: null, addedAt: now,
    });
  }
}
