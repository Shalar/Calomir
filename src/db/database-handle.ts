/**
 * Purpose: Holds the open MikroORM instance for normal mode and hands out per-operation entity managers.
 * Responsibilities: Expose fork() so every request or job works on its own unit of work.
 * Public APIs: DatabaseHandle
 * Dependencies: @mikro-orm/core, @mikro-orm/sql, @diademwom/db (Dialect)
 * Notes: Registered as a NestJS provider by value; services inject it by class token.
 */
import type { Dialect } from "@diademwom/db";
import type { EntityManager, MikroORM } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";

export class DatabaseHandle {
  public constructor(
    public readonly orm: MikroORM<AbstractSqlDriver>,
    public readonly dialect: Dialect,
  ) {}

  /** A fresh entity manager with its own identity map. */
  public fork(): EntityManager<AbstractSqlDriver> {
    return this.orm.em.fork();
  }

  public async close(): Promise<void> {
    await this.orm.close(true);
  }
}
