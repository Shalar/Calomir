/**
 * Purpose: Gives each integration test an empty database on the dialect under test.
 * Responsibilities: Read CALOMIR_TEST_DB, create a uniquely named Postgres/MariaDB database (or a
 *                   temp SQLite file), and drop it afterwards.
 * Public APIs: testDialect, createFreshDatabase, FreshDatabase, runSql
 * Dependencies: @diademwom/db
 * Notes: Server URLs default to docker-compose.test.yml; override with CALOMIR_TEST_PG_URL / CALOMIR_TEST_MARIADB_URL.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseConnector, type Dialect } from "@diademwom/db";
import type { DatabaseHandle } from "../../src/db/database-handle.js";

const DIALECT_BY_NAME: Record<string, Dialect> = { sqlite: "sqlite", postgres: "postgresql", postgresql: "postgresql", mariadb: "mariadb" };

export const testDialect: Dialect = DIALECT_BY_NAME[process.env["CALOMIR_TEST_DB"] ?? "sqlite"] ?? "sqlite";

const serverUrls: Record<Exclude<Dialect, "sqlite">, string> = {
  postgresql: process.env["CALOMIR_TEST_PG_URL"] ?? "postgres://calomir:calomir_test_pw@127.0.0.1:55433/calomir?sslmode=disable",
  mariadb: process.env["CALOMIR_TEST_MARIADB_URL"] ?? "mariadb://calomir:calomir_test_pw@127.0.0.1:53307/calomir?sslmode=disable",
};

const admin = new DatabaseConnector();

export interface FreshDatabase {
  readonly dialect: Dialect;
  readonly url: string;
  dispose(): Promise<void>;
}

/** Runs one statement on the given database, outside the app. */
export async function runSql(url: string, sql: string): Promise<unknown> {
  const orm = await admin.connect({ url, entities: [], orm: { discovery: { warnWhenNoEntities: false } } });
  try {
    return await orm.em.getConnection().execute(sql, [], "all");
  } finally {
    await orm.close(true);
  }
}

export async function createFreshDatabase(dialect: Dialect = testDialect): Promise<FreshDatabase> {
  if (dialect === "sqlite") {
    const directory = mkdtempSync(join(tmpdir(), "calomir-db-"));
    return {
      dialect,
      url: `sqlite:${join(directory, "test.db")}`,
      dispose: (): Promise<void> => {
        rmSync(directory, { recursive: true, force: true });
        return Promise.resolve();
      },
    };
  }
  const name = `calomir_t_${randomBytes(6).toString("hex")}`;
  const serverUrl = serverUrls[dialect];
  const quoted = dialect === "postgresql" ? `"${name}"` : `\`${name}\``;
  await runSql(serverUrl, `create database ${quoted}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return {
    dialect,
    url: url.toString(),
    dispose: async (): Promise<void> => {
      await runSql(serverUrl, dialect === "postgresql" ? `drop database if exists ${quoted} with (force)` : `drop database if exists ${quoted}`);
    },
  };
}

/** Opens the app's own ORM on a database (already migrated by the app) for test fixtures. */
export async function withAppDatabase<T>(url: string, work: (handle: DatabaseHandle) => Promise<T>): Promise<T> {
  const { DatabaseOpener } = await import("../../src/db/database-opener.js");
  const handle = await new DatabaseOpener(admin, "migrations").openAndMigrate(url);
  try {
    return await work(handle);
  } finally {
    await handle.close();
  }
}
