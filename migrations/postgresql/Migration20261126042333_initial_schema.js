import { Migration } from '@mikro-orm/migrations';

export class Migration20261126042333_initial_schema extends Migration {

  name = 'Migration20261126042333_initial_schema';

  async up() {
    this.addSql(`create table "calomir_audit_event" ("id" uuid not null, "occurred_at" timestamptz not null, "actor_user_id" uuid null, "actor_label" varchar(256) not null, "action" varchar(128) not null, "target" varchar(256) null, "details" jsonb null, "ip_address" varchar(64) null, primary key ("id"));`);
    this.addSql(`create index "calomir_audit_event_occurred_at_index" on "calomir_audit_event" ("occurred_at");`);
    this.addSql(`create index "calomir_audit_event_action_index" on "calomir_audit_event" ("action");`);

    this.addSql(`create table "calomir_group" ("id" uuid not null, "key" varchar(64) not null, "name" varchar(128) not null, "description" varchar(512) null, "builtin" boolean not null default false, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_group" add constraint "calomir_group_key_unique" unique ("key");`);

    this.addSql(`create table "calomir_group_permission" ("id" uuid not null, "group_id" uuid not null, "permission" varchar(128) not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_group_permission" add constraint "calomir_group_permission_group_id_permission_unique" unique ("group_id", "permission");`);

    this.addSql(`create table "calomir_system_state" ("key" varchar(128) not null, "value" jsonb not null, "updated_at" timestamptz not null, primary key ("key"));`);

    this.addSql(`create table "calomir_user" ("id" uuid not null, "username" varchar(128) not null, "display_name" varchar(256) not null, "email" varchar(320) null, "password_hash" text null, "source" varchar(16) not null default 'local', "disabled" boolean not null default false, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_user" add constraint "calomir_user_username_unique" unique ("username");`);

    this.addSql(`create table "calomir_session" ("id" varchar(64) not null, "user_id" uuid not null, "created_at" timestamptz not null, "expires_at" timestamptz not null, "last_seen_at" timestamptz not null, "ip_address" varchar(64) null, "user_agent" varchar(512) null, primary key ("id"));`);
    this.addSql(`create index "calomir_session_user_id_index" on "calomir_session" ("user_id");`);
    this.addSql(`create index "calomir_session_expires_at_index" on "calomir_session" ("expires_at");`);

    this.addSql(`create table "calomir_group_member" ("id" uuid not null, "group_id" uuid not null, "user_id" uuid not null, "source" varchar(16) not null default 'local', primary key ("id"));`);
    this.addSql(`create index "calomir_group_member_user_id_index" on "calomir_group_member" ("user_id");`);
    this.addSql(`alter table "calomir_group_member" add constraint "calomir_group_member_group_id_user_id_source_unique" unique ("group_id", "user_id", "source");`);

    this.addSql(`alter table "calomir_group_permission" add constraint "calomir_group_permission_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_session" add constraint "calomir_session_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_group_member" add constraint "calomir_group_member_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_group_member" add constraint "calomir_group_member_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table "calomir_group_permission" drop constraint "calomir_group_permission_group_id_foreign";`);
    this.addSql(`alter table "calomir_group_member" drop constraint "calomir_group_member_group_id_foreign";`);
    this.addSql(`alter table "calomir_session" drop constraint "calomir_session_user_id_foreign";`);
    this.addSql(`alter table "calomir_group_member" drop constraint "calomir_group_member_user_id_foreign";`);

    this.addSql(`drop table if exists "calomir_audit_event" cascade;`);
    this.addSql(`drop table if exists "calomir_group" cascade;`);
    this.addSql(`drop table if exists "calomir_group_permission" cascade;`);
    this.addSql(`drop table if exists "calomir_system_state" cascade;`);
    this.addSql(`drop table if exists "calomir_user" cascade;`);
    this.addSql(`drop table if exists "calomir_session" cascade;`);
    this.addSql(`drop table if exists "calomir_group_member" cascade;`);
  }

}
