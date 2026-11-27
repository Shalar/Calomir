import { Migration } from '@mikro-orm/migrations';

export class Migration20261126052415_identity_and_graph extends Migration {

  name = 'Migration20261126052415_identity_and_graph';

  async up() {
    this.addSql(`create table "calomir_group_edge" ("id" uuid not null, "child_id" uuid not null, "parent_id" uuid not null, primary key ("id"));`);
    this.addSql(`create index "calomir_group_edge_parent_id_index" on "calomir_group_edge" ("parent_id");`);
    this.addSql(`alter table "calomir_group_edge" add constraint "calomir_group_edge_child_id_parent_id_unique" unique ("child_id", "parent_id");`);

    this.addSql(`create table "calomir_oidc_provider" ("id" uuid not null, "slug" varchar(64) not null, "display_name" varchar(128) not null, "issuer" varchar(512) not null, "client_id" varchar(256) not null, "client_secret_ciphertext" text null, "scopes" varchar(512) not null default 'openid profile email', "groups_claim" varchar(128) not null default 'groups', "username_claim" varchar(128) not null default 'preferred_username', "enabled" boolean not null default true, "allow_insecure_http" boolean not null default false, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_oidc_provider" add constraint "calomir_oidc_provider_slug_unique" unique ("slug");`);

    this.addSql(`create table "calomir_oidc_login_state" ("id" varchar(64) not null, "provider_id" uuid not null, "code_verifier" varchar(128) not null, "nonce" varchar(128) not null, "return_to" varchar(512) not null, "expires_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_oidc_login_state_expires_at_index" on "calomir_oidc_login_state" ("expires_at");`);

    this.addSql(`create table "calomir_idp_group_mapping" ("id" uuid not null, "provider_id" uuid not null, "external_group" varchar(255) not null, "group_id" uuid not null, primary key ("id"));`);
    this.addSql(`create index "calomir_idp_group_mapping_group_id_index" on "calomir_idp_group_mapping" ("group_id");`);
    this.addSql(`alter table "calomir_idp_group_mapping" add constraint "calomir_idp_group_mapping_provider_id_external_gr_ac419_unique" unique ("provider_id", "external_group", "group_id");`);

    this.addSql(`create table "calomir_login_challenge" ("id" varchar(64) not null, "kind" varchar(16) not null, "user_id" uuid not null, "attempts" int not null default 0, "expires_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_login_challenge_expires_at_index" on "calomir_login_challenge" ("expires_at");`);

    this.addSql(`create table "calomir_user_identity" ("id" uuid not null, "user_id" uuid not null, "provider_id" uuid not null, "subject" varchar(255) not null, "last_login_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "calomir_user_identity_user_id_index" on "calomir_user_identity" ("user_id");`);
    this.addSql(`alter table "calomir_user_identity" add constraint "calomir_user_identity_provider_id_subject_unique" unique ("provider_id", "subject");`);

    this.addSql(`create table "calomir_user_mfa" ("user_id" uuid not null, "secret_ciphertext" text not null, "confirmed_at" timestamptz null, "recovery_code_hashes" jsonb not null, "last_used_step" int null, primary key ("user_id"));`);

    this.addSql(`alter table "calomir_session" add "method" varchar(16) not null default 'local', add "provider_id" uuid null, add "refresh_token_ciphertext" text null, add "idp_session_id" varchar(255) null, add "idp_subject" varchar(255) null, add "last_validated_at" timestamptz null;`);
    this.addSql(`alter table "calomir_session" add constraint "calomir_session_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);
    this.addSql(`create index "calomir_session_idp_session_id_index" on "calomir_session" ("idp_session_id");`);

    this.addSql(`alter table "calomir_group_edge" add constraint "calomir_group_edge_child_id_foreign" foreign key ("child_id") references "calomir_group" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_group_edge" add constraint "calomir_group_edge_parent_id_foreign" foreign key ("parent_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_oidc_login_state" add constraint "calomir_oidc_login_state_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_idp_group_mapping" add constraint "calomir_idp_group_mapping_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_idp_group_mapping" add constraint "calomir_idp_group_mapping_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_login_challenge" add constraint "calomir_login_challenge_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_user_identity" add constraint "calomir_user_identity_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_user_identity" add constraint "calomir_user_identity_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_user_mfa" add constraint "calomir_user_mfa_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on update cascade on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table "calomir_oidc_login_state" drop constraint "calomir_oidc_login_state_provider_id_foreign";`);
    this.addSql(`alter table "calomir_idp_group_mapping" drop constraint "calomir_idp_group_mapping_provider_id_foreign";`);
    this.addSql(`alter table "calomir_session" drop constraint "calomir_session_provider_id_foreign";`);
    this.addSql(`alter table "calomir_user_identity" drop constraint "calomir_user_identity_provider_id_foreign";`);

    this.addSql(`drop table if exists "calomir_group_edge" cascade;`);
    this.addSql(`drop table if exists "calomir_oidc_provider" cascade;`);
    this.addSql(`drop table if exists "calomir_oidc_login_state" cascade;`);
    this.addSql(`drop table if exists "calomir_idp_group_mapping" cascade;`);
    this.addSql(`drop table if exists "calomir_login_challenge" cascade;`);
    this.addSql(`drop table if exists "calomir_user_identity" cascade;`);
    this.addSql(`drop table if exists "calomir_user_mfa" cascade;`);

    this.addSql(`drop index "calomir_session_idp_session_id_index";`);
    this.addSql(`alter table "calomir_session" drop column "method", drop column "provider_id", drop column "refresh_token_ciphertext", drop column "idp_session_id", drop column "idp_subject", drop column "last_validated_at";`);
  }

}
