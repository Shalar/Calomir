import { Migration } from '@mikro-orm/migrations';

/**
 * Gemstone repositories move to @diademwom/repo-client's format (schemaVersion 1). Repositories added under the
 * old format (calomir-repository/1) can't be read any more, so the table is recreated, keyed by the publisher's
 * repository id, and holds the exact signed index bytes (null for a suggested repository not enabled yet) and
 * whether it's enabled. Installed widgets and themes stay; their link to the old
 * rows is cleared, so they show as "Replace" until they're installed again from a re-added repository.
 * Hand-written: the generated ALTERs would add NOT NULL columns to existing rows (refused by SQLite and Postgres).
 */
export class Migration20261204034115_repository_gemstones extends Migration {

  name = 'Migration20261204034115_repository_gemstones';

  async up() {
    this.addSql(`update "calomir_theme" set "source_repo" = null where "source_repo" is not null;`);
    this.addSql(`update "calomir_widget_package" set "source_repo" = null where "source_repo" is not null;`);
    this.addSql(`alter table "calomir_theme" alter column "source_repo" type varchar(64) using ("source_repo"::varchar(64));`);

    this.addSql(`drop table if exists "calomir_repository" cascade;`);
    this.addSql(`create table "calomir_repository" ("id" varchar(64) not null, "url" varchar(500) not null, "public_key" varchar(100) not null, "name" varchar(128) not null, "maintainer" varchar(128) null, "enabled" boolean not null default true, "index_bytes" bytea null, "index_signature" varchar(128) null, "index_updated_at" timestamptz null, "checked_at" timestamptz null, "last_error" varchar(32) null, "added_by" uuid null, "added_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_repository" add constraint "calomir_repository_url_unique" unique ("url");`);
  }

  async down() {
    this.addSql(`update "calomir_theme" set "source_repo" = null where "source_repo" is not null;`);
    this.addSql(`update "calomir_widget_package" set "source_repo" = null where "source_repo" is not null;`);
    this.addSql(`alter table "calomir_theme" alter column "source_repo" type uuid using ("source_repo"::text::uuid);`);

    this.addSql(`drop table if exists "calomir_repository" cascade;`);
    this.addSql(`create table "calomir_repository" ("id" uuid not null, "url" varchar(500) not null, "public_key" varchar(100) not null, "name" varchar(128) not null, "signed_index" jsonb not null, "generated_at" timestamptz not null, "checked_at" timestamptz not null, "last_error" varchar(32) null, "added_by" uuid null, "added_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_repository" add constraint "calomir_repository_url_unique" unique ("url");`);
  }

}
