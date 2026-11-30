import { Migration } from '@mikro-orm/migrations';

export class Migration20261129221018_widgets extends Migration {

  name = 'Migration20261129221018_widgets';

  async up() {
    this.addSql(`create table "calomir_secret" ("id" uuid not null, "name" varchar(128) not null, "description" varchar(500) not null default '', "value_cipher" text not null, "allowed_origins" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_secret" add constraint "calomir_secret_name_unique" unique ("name");`);

    this.addSql(`create table "calomir_widget" ("id" uuid not null, "type" varchar(64) not null, "title" varchar(128) not null, "enabled" boolean not null default true, "position" varchar(255) not null, "settings" jsonb not null, "version" int not null default 1, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_type_index" on "calomir_widget" ("type");`);

    this.addSql(`create table "calomir_scope_rule" ("id" uuid not null, "widget_id" uuid not null, "group_id" uuid not null, "scope" varchar(160) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_scope_rule_widget_id_index" on "calomir_scope_rule" ("widget_id");`);
    this.addSql(`create index "calomir_scope_rule_group_id_index" on "calomir_scope_rule" ("group_id");`);
    this.addSql(`alter table "calomir_scope_rule" add constraint "calomir_scope_rule_widget_id_group_id_scope_unique" unique ("widget_id", "group_id", "scope");`);

    this.addSql(`create table "calomir_linked_account" ("id" uuid not null, "user_id" uuid not null, "widget_id" uuid not null, "service_entry" uuid not null, "external_id" varchar(255) not null, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_linked_account_user_id_index" on "calomir_linked_account" ("user_id");`);
    this.addSql(`alter table "calomir_linked_account" add constraint "calomir_linked_account_user_id_widget_id_service_entry_unique" unique ("user_id", "widget_id", "service_entry");`);

    this.addSql(`create table "calomir_widget_group" ("id" uuid not null, "widget_id" uuid not null, "group_id" uuid not null, "rule" varchar(8) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_group_group_id_index" on "calomir_widget_group" ("group_id");`);
    this.addSql(`alter table "calomir_widget_group" add constraint "calomir_widget_group_widget_id_group_id_unique" unique ("widget_id", "group_id");`);

    this.addSql(`create table "calomir_widget_package" ("id" varchar(64) not null, "version" varchar(32) not null, "manifest" jsonb not null, "builtin" boolean not null default false, "enabled" boolean not null default false, "approved_version" varchar(32) null, "approved_by" uuid null, "approved_at" timestamptz null, "installed_by" uuid null, "installed_at" timestamptz not null, "source_repo" varchar(500) null, "sha256" varchar(64) null, primary key ("id"));`);

    this.addSql(`create table "calomir_widget_file" ("package_id" varchar(64) not null, "path" varchar(255) not null, "content_type" varchar(64) not null, "content" bytea not null, primary key ("package_id", "path"));`);

    this.addSql(`alter table "calomir_scope_rule" add constraint "calomir_scope_rule_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_scope_rule" add constraint "calomir_scope_rule_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_linked_account" add constraint "calomir_linked_account_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_linked_account" add constraint "calomir_linked_account_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_group" add constraint "calomir_widget_group_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_group" add constraint "calomir_widget_group_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_file" add constraint "calomir_widget_file_package_id_foreign" foreign key ("package_id") references "calomir_widget_package" ("id") on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table "calomir_scope_rule" drop constraint "calomir_scope_rule_widget_id_foreign";`);
    this.addSql(`alter table "calomir_linked_account" drop constraint "calomir_linked_account_widget_id_foreign";`);
    this.addSql(`alter table "calomir_widget_group" drop constraint "calomir_widget_group_widget_id_foreign";`);
    this.addSql(`alter table "calomir_widget_file" drop constraint "calomir_widget_file_package_id_foreign";`);

    this.addSql(`drop table if exists "calomir_secret" cascade;`);
    this.addSql(`drop table if exists "calomir_widget" cascade;`);
    this.addSql(`drop table if exists "calomir_scope_rule" cascade;`);
    this.addSql(`drop table if exists "calomir_linked_account" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_group" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_package" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_file" cascade;`);
  }

}
