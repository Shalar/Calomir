/**
 * Purpose: Checks that the app's migrations apply, roll back completely, and re-apply on the database under test,
 *          and that a database set up by a Calomir from before the fresh start (1.1.0-alpha.9) is refused.
 * Dependencies: @diademwom/db, ../../src/db/database-opener, ../support/test-databases
 */
import { DatabaseConnector } from "@diademwom/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DatabaseOpener } from "../../src/db/database-opener.js";
import { OWNED_TABLE_PREFIX, TableOwnership } from "../../src/db/table-ownership.js";
import { createFreshDatabase, testDialect, type FreshDatabase } from "../support/test-databases.js";

describe(`migrations on ${testDialect}`, () => {
  let database: FreshDatabase;
  beforeEach(async () => { database = await createFreshDatabase(); });
  afterEach(async () => { await database.dispose(); });

  it("apply, roll back fully, and apply again", async () => {
    const connector = new DatabaseConnector();
    const opener = new DatabaseOpener(connector, "migrations");
    const orm = await opener.connect(database.url);
    try {
      expect((await opener.migrate(orm)).length).toBeGreaterThan(0);
      const rolledBack = await connector.rollback(orm, { basePath: "migrations", all: true });
      expect(rolledBack.reverted.length).toBeGreaterThan(0);
      const remaining = await orm.em.getConnection().execute(
        testDialect === "sqlite"
          ? `select name from sqlite_master where type = 'table' and name like '${OWNED_TABLE_PREFIX}%' and name <> 'calomir_migrations'`
          : `select table_name as name from information_schema.tables where table_name like '${OWNED_TABLE_PREFIX}%' and table_name <> 'calomir_migrations' and table_schema = ${testDialect === "postgresql" ? "current_schema()" : "database()"}`,
      );
      expect(remaining).toEqual([]);
      expect((await opener.migrate(orm)).length).toBeGreaterThan(0);
      expect(await new TableOwnership().listForeignTables(orm, testDialect)).toEqual([]);
    } finally {
      await orm.close(true);
    }
  });

  it("apply once, and refuse a database set up by an older Calomir", async () => {
    const connector = new DatabaseConnector();
    const opener = new DatabaseOpener(connector, "migrations");
    const orm = await opener.connect(database.url);
    try {
      expect((await opener.migrate(orm)).length).toBeGreaterThan(0);
      expect(await opener.migrate(orm)).toEqual([]);
      // As if this database had run a migration from before the fresh start.
      await orm.em.getConnection().execute(`insert into calomir_migrations (name, executed_at) values ('Migration20261126042333_initial_schema', ${testDialect === "sqlite" ? "'2026-11-26 00:00:00'" : "current_timestamp"})`);
      await expect(opener.migrate(orm)).rejects.toThrow("set up by an older Calomir");
    } finally {
      await orm.close(true);
    }
  });
});
