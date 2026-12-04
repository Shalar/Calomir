import { Migration } from '@mikro-orm/migrations';

/**
 * Gemstone repositories move to @diademwom/repo-client's format (schemaVersion 1). Repositories added under the
 * old format (calomir-repository/1) can't be read any more, so the table is recreated, keyed by the publisher's
 * repository id, and holds the exact signed index bytes. Installed widgets and themes stay; their link to the old
 * rows is cleared, so they show as "Replace" until they're installed again from a re-added repository.
 * Hand-written: the generated ALTERs would add NOT NULL columns to existing rows (refused by SQLite and Postgres).
 */
export class Migration20261204034115_repository_gemstones extends Migration {

  name = 'Migration20261204034115_repository_gemstones';

  async up() {
    this.addSql(`update \`calomir_theme\` set \`source_repo\` = null where \`source_repo\` is not null;`);
    this.addSql(`update \`calomir_widget_package\` set \`source_repo\` = null where \`source_repo\` is not null;`);

    this.addSql(`drop table if exists \`calomir_repository\`;`);
    this.addSql(`create table \`calomir_repository\` (\`id\` text not null primary key, \`url\` text not null, \`public_key\` text not null, \`name\` text not null, \`maintainer\` text null, \`index_bytes\` blob not null, \`index_signature\` text not null, \`index_updated_at\` datetime not null, \`checked_at\` datetime not null, \`last_error\` text null, \`added_by\` text null, \`added_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_repository_url_unique\` on \`calomir_repository\` (\`url\`);`);
  }

  async down() {
    this.addSql(`update \`calomir_theme\` set \`source_repo\` = null where \`source_repo\` is not null;`);
    this.addSql(`update \`calomir_widget_package\` set \`source_repo\` = null where \`source_repo\` is not null;`);

    this.addSql(`drop table if exists \`calomir_repository\`;`);
    this.addSql(`create table \`calomir_repository\` (\`id\` text not null primary key, \`url\` text not null, \`public_key\` text not null, \`name\` text not null, \`signed_index\` json not null, \`generated_at\` datetime not null, \`checked_at\` datetime not null, \`last_error\` text null, \`added_by\` text null, \`added_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_repository_url_unique\` on \`calomir_repository\` (\`url\`);`);
  }

}
