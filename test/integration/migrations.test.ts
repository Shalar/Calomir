/**
 * Purpose: Checks that the app's migrations apply, roll back completely, and re-apply on the database under test,
 *          and that the gemstone repository migration handles an alpha.1 database with repositories in it.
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

  it("moves repositories to the gemstone format and drops built-in widgets: old rows dropped, installed packages kept", async () => {
    const connector = new DatabaseConnector();
    const opener = new DatabaseOpener(connector, "migrations");
    const orm = await opener.connect(database.url);
    const sql = async (statement: string): Promise<Record<string, unknown>[]> => orm.em.getConnection().execute(statement, [], "all");
    const q = (name: string): string => (testDialect === "mariadb" ? `\`${name}\`` : `"${name}"`);
    const repo = "11111111-2222-4333-8444-555555555555";
    try {
      await opener.migrate(orm);
      await connector.rollback(orm, { basePath: "migrations", to: "Migration20261203050134_repositories" });
      // An alpha.1 database: a repository in the old format, and a theme and a widget package installed from it.
      await sql(`insert into ${q("calomir_repository")} (${["id", "url", "public_key", "name", "signed_index", "generated_at", "checked_at", "last_error", "added_by", "added_at"].map(q).join(", ")}) values ('${repo}', 'https://repo.example/index.json', 'ed25519:${"A".repeat(43)}=', 'Old', '{"format":"calomir-repository/1"}', '2026-12-01 00:00:00', '2026-12-01 00:00:00', null, null, '2026-12-01 00:00:00')`);
      await sql(`insert into ${q("calomir_theme")} (${["name", "display_name", "document", "installed_by", "source_repo", "source_version", "installed_at"].map(q).join(", ")}) values ('harbor', 'Harbor', '{}', null, '${repo}', '1.0.0', '2026-12-01 00:00:00')`);
      await sql(`insert into ${q("calomir_widget_package")} (${["id", "version", "manifest", "builtin", "enabled", "installed_at", "source_repo", "sha256"].map(q).join(", ")}) values ('writer', '1.0.0', '{}', false, false, '2026-12-01 00:00:00', '${repo}', null)`);
      await sql(`insert into ${q("calomir_widget_package")} (${["id", "version", "manifest", "builtin", "enabled", "installed_at"].map(q).join(", ")}) values ('calendar', '1.4.0', '{}', true, true, '2026-12-01 00:00:00')`);

      expect(await opener.migrate(orm)).toEqual(["Migration20261204034115_repository_gemstones", "Migration20261204045434_remove_builtin_widgets", "Migration20261204122147_secret_types", "Migration20261204181414_menu_ping_url", "Migration20261204191209_widget_storage", "Migration20261204194414_personal_sources", "Migration20261207035205_secret_pairs"]);
      expect(await sql(`select * from ${q("calomir_repository")}`)).toEqual([]);
      expect(await sql(`select ${q("source_repo")} as repo, ${q("source_version")} as version from ${q("calomir_theme")}`)).toEqual([{ repo: null, version: "1.0.0" }]);
      expect(await sql(`select ${q("id")} as id, ${q("source_repo")} as repo, ${q("enabled")} as enabled from ${q("calomir_widget_package")} order by ${q("id")}`)).toEqual([
        { id: "calendar", repo: null, enabled: expect.anything() as unknown }, { id: "writer", repo: null, enabled: expect.anything() as unknown },
      ]);
      // A publisher's repository id fits where the uuid was.
      await sql(`update ${q("calomir_theme")} set ${q("source_repo")} = '${"r".repeat(64)}'`);

      await connector.rollback(orm, { basePath: "migrations", to: "Migration20261203050134_repositories" });
      expect(await sql(`select ${q("source_repo")} as repo from ${q("calomir_theme")}`)).toEqual([{ repo: null }]);
      expect(await opener.migrate(orm)).toEqual(["Migration20261204034115_repository_gemstones", "Migration20261204045434_remove_builtin_widgets", "Migration20261204122147_secret_types", "Migration20261204181414_menu_ping_url", "Migration20261204191209_widget_storage", "Migration20261204194414_personal_sources", "Migration20261207035205_secret_pairs"]);
    } finally {
      await orm.close(true);
    }
  });
});
