/**
 * Purpose: Decides which tables in a database belong to the dashboard.
 * Responsibilities: List the database's tables and return those the dashboard does not own.
 * Public APIs: TableOwnership, OWNED_TABLE_PREFIX, MIGRATIONS_TABLE
 * Dependencies: @mikro-orm/sql, @diademwom/db (Dialect)
 * Notes: Read-only. Foreign tables are reported to setup so it can warn; nothing here modifies them.
 */
import type { Dialect } from "@diademwom/db";
import type { MikroORM } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";

export const OWNED_TABLE_PREFIX = "calomir_";
export const MIGRATIONS_TABLE = "calomir_migrations";

const TABLE_LIST_QUERIES: Record<Dialect, string> = {
  postgresql:
    "select table_name as name from information_schema.tables where table_schema = current_schema() and table_type = 'BASE TABLE'",
  mariadb:
    "select table_name as name from information_schema.tables where table_schema = database() and table_type = 'BASE TABLE'",
  sqlite: "select name from sqlite_master where type = 'table' and name not like 'sqlite_%'",
};

export class TableOwnership {
  public async listForeignTables(orm: MikroORM<AbstractSqlDriver>, dialect: Dialect): Promise<string[]> {
    return (await this.listTables(orm, dialect)).foreign;
  }

  /** The dashboard's own tables (calomir_*) and everyone else's, each sorted. */
  public async listTables(orm: MikroORM<AbstractSqlDriver>, dialect: Dialect): Promise<{ own: string[]; foreign: string[] }> {
    const rows: unknown = await orm.em.getConnection().execute(TABLE_LIST_QUERIES[dialect]);
    const names = TableOwnership.readNames(rows).sort();
    return { own: names.filter((name) => name.startsWith(OWNED_TABLE_PREFIX)), foreign: names.filter((name) => !name.startsWith(OWNED_TABLE_PREFIX)) };
  }

  private static readNames(rows: unknown): string[] {
    if (!Array.isArray(rows)) {
      return [];
    }
    const names: string[] = [];
    for (const row of rows as unknown[]) {
      if (typeof row === "object" && row !== null) {
        // MariaDB may return the column as NAME or TABLE_NAME depending on version.
        const record = row as Record<string, unknown>;
        const value = record["name"] ?? record["NAME"] ?? record["TABLE_NAME"];
        if (typeof value === "string") {
          names.push(value);
        }
      }
    }
    return names;
  }
}
