/**
 * Purpose: A named counter in calomir_system_state that changes whenever some shared data changes.
 * Responsibilities: Lock-and-bump it inside a write transaction (which also serializes writers across
 *                   requests and instances), and read it so caches and live pushes can notice changes.
 * Public APIs: VersionCounter, VersionKeys
 * Dependencies: @mikro-orm/core, @mikro-orm/sql, zod, ../db/entities, ./system-state-store
 * Notes: The bump UPDATEs the row first. On Postgres and MariaDB that row lock makes concurrent writers
 *        run one after another; SQLite has a single writer anyway.
 */
import { z } from "zod";
import type { EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { SystemState } from "../db/entities/index.js";
import { SystemStateStore } from "./system-state-store.js";

export const VersionKeys = {
  authz: "authz.version",
  menu: "menu.version",
  widgets: "widgets.version",
} as const;

export class VersionCounter {
  private readonly state = new SystemStateStore();

  public constructor(private readonly key: string) {}

  public async ensure(em: EntityManager<AbstractSqlDriver>): Promise<void> {
    await this.state.claim(em, this.key, 0);
  }

  public async read(em: EntityManager<AbstractSqlDriver>): Promise<number> {
    return (await this.state.read(em, this.key, z.number().int())) ?? 0;
  }

  /** Locks the counter row for the rest of the transaction and increments it. Call first in the transaction. */
  public async bumpLocked(em: EntityManager<AbstractSqlDriver>): Promise<number> {
    const touched = await em.nativeUpdate(SystemState, { key: this.key }, { updatedAt: new Date() });
    if (touched === 0) {
      await this.ensure(em);
      await em.nativeUpdate(SystemState, { key: this.key }, { updatedAt: new Date() });
    }
    const next = (await this.read(em)) + 1;
    await em.nativeUpdate(SystemState, { key: this.key }, { value: next });
    return next;
  }
}
