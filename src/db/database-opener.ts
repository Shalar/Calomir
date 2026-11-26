/**
 * Purpose: Opens the dashboard's database and brings its schema up to date.
 * Responsibilities: connect() through @diademwom/db with the app's entities, run migrations, and
 *                   return a DatabaseHandle.
 * Public APIs: DatabaseOpener
 * Dependencies: @diademwom/db, ./entities, ./table-ownership
 * Notes: migrate() holds a database lock, so instances starting together are safe.
 */
import { ConnectionUrlParser, type DatabaseConnector, type RetryPolicy } from "@diademwom/db";
import type { MikroORM } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { DatabaseHandle } from "./database-handle.js";
import { entities } from "./entities/index.js";
import { MIGRATIONS_TABLE } from "./table-ownership.js";

export class DatabaseOpener {
  public constructor(
    private readonly connector: DatabaseConnector,
    private readonly migrationsDir: string,
  ) {}

  /** Connect without migrating, e.g. to inspect tables during setup. */
  public async connect(url: string, retry?: RetryPolicy): Promise<MikroORM<AbstractSqlDriver>> {
    return this.connector.connect({
      url,
      entities,
      ...(retry === undefined ? {} : { retry }),
      orm: { migrations: { tableName: MIGRATIONS_TABLE } },
    });
  }

  public async migrate(orm: MikroORM<AbstractSqlDriver>): Promise<readonly string[]> {
    const result = await this.connector.migrate(orm, { basePath: this.migrationsDir });
    return result.applied;
  }

  public async openAndMigrate(url: string, retry?: RetryPolicy): Promise<DatabaseHandle> {
    const orm = await this.connect(url, retry);
    try {
      await this.migrate(orm);
    } catch (error: unknown) {
      await orm.close(true);
      throw error;
    }
    return new DatabaseHandle(orm, new ConnectionUrlParser().parse(url).dialect);
  }
}
