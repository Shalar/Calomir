/**
 * Purpose: Opens the dashboard's database and brings its schema up to date.
 * Responsibilities: connect() through @diademwom/db with the app's entities, run migrations, and
 *                   return a DatabaseHandle. Refuse a database whose migration history this version doesn't have.
 * Public APIs: DatabaseOpener, OLDER_DATABASE
 * Dependencies: @diademwom/db, node:fs, ./entities, ./table-ownership, ../errors/app-errors
 * Notes: migrate() holds a database lock, so instances starting together are safe.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ConnectionUrlParser, type DatabaseConnector, type RetryPolicy } from "@diademwom/db";
import type { MikroORM } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { IncompatibleDatabaseError } from "../errors/app-errors.js";
import { DatabaseHandle } from "./database-handle.js";
import { entities } from "./entities/index.js";
import { MIGRATIONS_TABLE } from "./table-ownership.js";

/** Why an older database is refused, for the log and the setup wizard. */
export const OLDER_DATABASE = "This database was set up by an older Calomir (before 1.1.0-alpha.9), whose database history this version doesn't continue. Start with a new, empty database (or data directory, for SQLite) and set Calomir up again.";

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
    await this.assertKnownHistory(orm);
    const result = await this.connector.migrate(orm, { basePath: this.migrationsDir });
    return result.applied;
  }

  /**
   * Refuses a database that ran migrations this Calomir doesn't have: one made before 1.1.0-alpha.9, whose migrations
   * were folded into a fresh start. Migrating it would fail halfway; it needs a new database instead.
   */
  private async assertKnownHistory(orm: MikroORM<AbstractSqlDriver>): Promise<void> {
    if (await this.isFromOlderCalomir(orm)) {
      throw new IncompatibleDatabaseError(OLDER_DATABASE);
    }
  }

  /** Whether the database ran migrations this Calomir doesn't have (set up before 1.1.0-alpha.9). */
  public async isFromOlderCalomir(orm: MikroORM<AbstractSqlDriver>): Promise<boolean> {
    const known = new Set(["sqlite", "postgresql", "mariadb"].flatMap((dialect) => {
      const folder = join(this.migrationsDir, dialect);
      return existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith(".js")).map((file) => file.slice(0, -3)) : [];
    }));
    let applied: string[];
    try {
      const rows = await orm.em.fork().getConnection().execute<{ name: unknown }[]>(`select name from ${MIGRATIONS_TABLE}`);
      applied = rows.map((row) => String(row.name).replace(/\.(js|ts)$/, ""));
    } catch {
      // No migrations table yet: a new database.
      return false;
    }
    return applied.some((name) => !known.has(name));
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
