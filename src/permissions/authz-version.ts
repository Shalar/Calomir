/**
 * Purpose: A counter that changes whenever anything affecting permissions changes.
 * Responsibilities: Lock-and-bump it inside a write transaction (which also serializes graph changes
 *                   across requests and instances), and read it for cache checks.
 * Public APIs: AuthzVersion
 * Dependencies: @mikro-orm/core, ../db/entities, ../system/system-state-store
 * Notes: The bump UPDATEs the row first. On Postgres and MariaDB that row lock makes concurrent
 *        graph edits run one after another; SQLite has a single writer anyway.
 */
import { z } from "zod";
import type { EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { SystemState } from "../db/entities/index.js";
import { SystemStateStore } from "../system/system-state-store.js";

const KEY = "authz.version";

export class AuthzVersion {
  private readonly state = new SystemStateStore();

  public async ensure(em: EntityManager<AbstractSqlDriver>): Promise<void> {
    await this.state.claim(em, KEY, 0);
  }

  public async read(em: EntityManager<AbstractSqlDriver>): Promise<number> {
    return (await this.state.read(em, KEY, z.number().int())) ?? 0;
  }

  /** Locks the version row for the rest of the transaction and increments it. Call first in the transaction. */
  public async bumpLocked(em: EntityManager<AbstractSqlDriver>): Promise<number> {
    const touched = await em.nativeUpdate(SystemState, { key: KEY }, { updatedAt: new Date() });
    if (touched === 0) {
      await this.ensure(em);
      await em.nativeUpdate(SystemState, { key: KEY }, { updatedAt: new Date() });
    }
    const next = (await this.read(em)) + 1;
    await em.nativeUpdate(SystemState, { key: KEY }, { value: next });
    return next;
  }
}
