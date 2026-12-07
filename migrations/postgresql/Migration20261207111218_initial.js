import { Migration } from '@mikro-orm/migrations';

export class Migration20261207111218_initial extends Migration {

  name = 'Migration20261207111218_initial';

  async up() {
    this.addSql(`create table "calomir_audit_event" ("id" uuid not null, "occurred_at" timestamptz not null, "actor_user_id" uuid null, "actor_label" varchar(256) not null, "action" varchar(128) not null, "target" varchar(256) null, "details" jsonb null, "ip_address" varchar(64) null, primary key ("id"));`);
    this.addSql(`create index "calomir_audit_event_occurred_at_index" on "calomir_audit_event" ("occurred_at");`);
    this.addSql(`create index "calomir_audit_event_action_index" on "calomir_audit_event" ("action");`);

    this.addSql(`create table "calomir_icon" ("id" uuid not null, "name" varchar(64) not null, "media_type" varchar(64) not null, "bytes" bytea not null, "size" int not null, "sha256" varchar(64) not null, "uploaded_by" varchar(128) null, "uploaded_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_icon" add constraint "calomir_icon_name_unique" unique ("name");`);

    this.addSql(`create table "calomir_group" ("id" uuid not null, "key" varchar(64) not null, "name" varchar(128) not null, "description" varchar(512) null, "builtin" boolean not null default false, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_group" add constraint "calomir_group_key_unique" unique ("key");`);

    this.addSql(`create table "calomir_group_edge" ("id" uuid not null, "child_id" uuid not null, "parent_id" uuid not null, primary key ("id"));`);
    this.addSql(`create index "calomir_group_edge_parent_id_index" on "calomir_group_edge" ("parent_id");`);
    this.addSql(`alter table "calomir_group_edge" add constraint "calomir_group_edge_child_id_parent_id_unique" unique ("child_id", "parent_id");`);

    this.addSql(`create table "calomir_group_password_policy" ("group_id" uuid not null, "policy" jsonb not null, "updated_at" timestamptz not null, primary key ("group_id"));`);

    this.addSql(`create table "calomir_group_permission" ("id" uuid not null, "group_id" uuid not null, "permission" varchar(128) not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_group_permission" add constraint "calomir_group_permission_group_id_permission_unique" unique ("group_id", "permission");`);

    this.addSql(`create table "calomir_theme" ("name" varchar(64) not null, "display_name" varchar(128) not null, "document" jsonb not null, "installed_by" uuid null, "source_repo" varchar(64) null, "source_version" varchar(32) null, "installed_at" timestamptz not null, primary key ("name"));`);

    this.addSql(`create table "calomir_job" ("key" varchar(64) not null, "enabled" boolean not null default true, "interval_hours" int not null, "next_run_at" timestamptz not null, "lease_until" timestamptz null, "lease_owner" varchar(64) null, "last_started_at" timestamptz null, "last_finished_at" timestamptz null, "last_status" varchar(16) null, "last_error" varchar(500) null, "last_result" jsonb null, "updated_at" timestamptz not null, primary key ("key"));`);

    this.addSql(`create table "calomir_menu_item" ("id" uuid not null, "kind" varchar(16) not null, "parent_id" uuid null, "position" varchar(255) not null, "label" varchar(128) not null, "url" text null, "ping_url" text null, "open_mode" varchar(16) not null default 'frame', "icon" varchar(255) null, "enabled" boolean not null default true, "frame_status" varchar(16) null, "version" int not null default 1, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_menu_item_parent_id_index" on "calomir_menu_item" ("parent_id");`);

    this.addSql(`create table "calomir_menu_item_group" ("id" uuid not null, "item_id" uuid not null, "group_id" uuid not null, "rule" varchar(8) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_menu_item_group_group_id_index" on "calomir_menu_item_group" ("group_id");`);
    this.addSql(`alter table "calomir_menu_item_group" add constraint "calomir_menu_item_group_item_id_group_id_unique" unique ("item_id", "group_id");`);

    this.addSql(`create table "calomir_oidc_provider" ("id" uuid not null, "slug" varchar(64) not null, "display_name" varchar(128) not null, "issuer" varchar(512) not null, "client_id" varchar(256) not null, "client_secret_ciphertext" text null, "scopes" varchar(512) not null default 'openid profile email', "groups_claim" varchar(128) not null default 'groups', "username_claim" varchar(128) not null default 'preferred_username', "enabled" boolean not null default true, "position" varchar(255) null, "allow_insecure_http" boolean not null default false, "link_by_verified_email" boolean not null default false, "trust_emails" boolean not null default false, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_oidc_provider" add constraint "calomir_oidc_provider_slug_unique" unique ("slug");`);

    this.addSql(`create table "calomir_oidc_login_state" ("id" varchar(64) not null, "provider_id" uuid not null, "code_verifier" text not null, "nonce" text not null, "return_to" varchar(512) not null, "silent" boolean not null default false, "expires_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_oidc_login_state_expires_at_index" on "calomir_oidc_login_state" ("expires_at");`);

    this.addSql(`create table "calomir_idp_group_mapping" ("id" uuid not null, "provider_id" uuid not null, "external_group" varchar(255) not null, "group_id" uuid not null, primary key ("id"));`);
    this.addSql(`create index "calomir_idp_group_mapping_group_id_index" on "calomir_idp_group_mapping" ("group_id");`);
    this.addSql(`alter table "calomir_idp_group_mapping" add constraint "calomir_idp_group_mapping_provider_id_external_gr_ac419_unique" unique ("provider_id", "external_group", "group_id");`);

    this.addSql(`create table "calomir_preference" ("owner" varchar(64) not null, "key" varchar(64) not null, "value" jsonb not null, "updated_at" timestamptz not null, primary key ("owner", "key"));`);

    this.addSql(`create table "calomir_repository" ("id" varchar(64) not null, "url" varchar(500) not null, "public_key" varchar(100) not null, "name" varchar(128) not null, "maintainer" varchar(128) null, "enabled" boolean not null default true, "index_bytes" bytea null, "index_signature" varchar(128) null, "index_updated_at" timestamptz null, "checked_at" timestamptz null, "last_error" varchar(32) null, "added_by" uuid null, "added_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_repository" add constraint "calomir_repository_url_unique" unique ("url");`);

    this.addSql(`create table "calomir_secret" ("id" uuid not null, "name" varchar(128) not null, "description" varchar(500) not null default '', "type" varchar(16) not null default 'key', "service" varchar(40) not null, "choices" jsonb null, "value_cipher" text not null, "allowed_origins" jsonb not null, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_secret" add constraint "calomir_secret_name_unique" unique ("name");`);

    this.addSql(`create table "calomir_system_state" ("key" varchar(128) not null, "value" jsonb not null, "updated_at" timestamptz not null, primary key ("key"));`);

    this.addSql(`create table "calomir_theme_image" ("name" varchar(128) not null, "theme" varchar(64) not null, "media_type" varchar(64) not null, "bytes" bytea not null, "size" int not null, "sha256" varchar(64) not null, "updated_at" timestamptz not null, primary key ("name"));`);
    this.addSql(`create index "calomir_theme_image_theme_index" on "calomir_theme_image" ("theme");`);

    this.addSql(`create table "calomir_user" ("id" uuid not null, "username" varchar(128) not null, "display_name" varchar(256) not null, "email" varchar(320) null, "email_verified_at" timestamptz null, "password_hash" text null, "source" varchar(16) not null default 'local', "disabled" boolean not null default false, "password_change_required" boolean not null default false, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_user" add constraint "calomir_user_username_unique" unique ("username");`);

    this.addSql(`create table "calomir_session" ("id" varchar(64) not null, "user_id" uuid not null, "created_at" timestamptz not null, "expires_at" timestamptz not null, "last_seen_at" timestamptz not null, "ip_address" varchar(64) null, "user_agent" varchar(512) null, "method" varchar(16) not null default 'local', "provider_id" uuid null, "refresh_token_ciphertext" text null, "id_token_ciphertext" text null, "idp_session_id" varchar(255) null, "idp_subject" varchar(255) null, "last_validated_at" timestamptz null, "preview_kind" varchar(8) null, "preview_target" uuid null, primary key ("id"));`);
    this.addSql(`create index "calomir_session_user_id_index" on "calomir_session" ("user_id");`);
    this.addSql(`create index "calomir_session_expires_at_index" on "calomir_session" ("expires_at");`);
    this.addSql(`create index "calomir_session_idp_session_id_index" on "calomir_session" ("idp_session_id");`);

    this.addSql(`create table "calomir_menu_item_user" ("id" uuid not null, "item_id" uuid not null, "user_id" uuid not null, "rule" varchar(8) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_menu_item_user_user_id_index" on "calomir_menu_item_user" ("user_id");`);
    this.addSql(`alter table "calomir_menu_item_user" add constraint "calomir_menu_item_user_item_id_user_id_unique" unique ("item_id", "user_id");`);

    this.addSql(`create table "calomir_login_challenge" ("id" varchar(64) not null, "kind" varchar(16) not null, "user_id" uuid not null, "attempts" int not null default 0, "expires_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_login_challenge_expires_at_index" on "calomir_login_challenge" ("expires_at");`);

    this.addSql(`create table "calomir_group_member" ("id" uuid not null, "group_id" uuid not null, "user_id" uuid not null, "source" varchar(16) not null default 'local', primary key ("id"));`);
    this.addSql(`create index "calomir_group_member_user_id_index" on "calomir_group_member" ("user_id");`);
    this.addSql(`alter table "calomir_group_member" add constraint "calomir_group_member_group_id_user_id_source_unique" unique ("group_id", "user_id", "source");`);

    this.addSql(`create table "calomir_email_token" ("id" uuid not null, "token_hash" varchar(64) not null, "user_id" uuid not null, "purpose" varchar(16) not null, "email" varchar(320) not null, "binding_hash" varchar(64) null, "payload_ciphertext" text null, "expires_at" timestamptz not null, "used_at" timestamptz null, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_email_token" add constraint "calomir_email_token_token_hash_unique" unique ("token_hash");`);
    this.addSql(`create index "calomir_email_token_user_id_index" on "calomir_email_token" ("user_id");`);
    this.addSql(`create index "calomir_email_token_binding_hash_index" on "calomir_email_token" ("binding_hash");`);

    this.addSql(`create table "calomir_user_identity" ("id" uuid not null, "user_id" uuid not null, "provider_id" uuid not null, "subject" varchar(255) not null, "last_login_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "calomir_user_identity_user_id_index" on "calomir_user_identity" ("user_id");`);
    this.addSql(`alter table "calomir_user_identity" add constraint "calomir_user_identity_provider_id_subject_unique" unique ("provider_id", "subject");`);

    this.addSql(`create table "calomir_user_mfa" ("user_id" uuid not null, "secret_ciphertext" text not null, "confirmed_at" timestamptz null, "recovery_code_hashes" jsonb not null, "last_used_step" int null, primary key ("user_id"));`);

    this.addSql(`create table "calomir_widget" ("id" uuid not null, "type" varchar(64) not null, "title" varchar(128) not null, "enabled" boolean not null default true, "position" varchar(255) not null, "settings" jsonb not null, "storage_per_user" int null, "storage_total" int null, "personal_max" int null, "personal_origins" jsonb null, "version" int not null default 1, "created_at" timestamptz not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_type_index" on "calomir_widget" ("type");`);

    this.addSql(`create table "calomir_scope_rule_user" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "scope" varchar(160) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_scope_rule_user_widget_id_index" on "calomir_scope_rule_user" ("widget_id");`);
    this.addSql(`create index "calomir_scope_rule_user_user_id_index" on "calomir_scope_rule_user" ("user_id");`);
    this.addSql(`alter table "calomir_scope_rule_user" add constraint "calomir_scope_rule_user_widget_id_user_id_scope_unique" unique ("widget_id", "user_id", "scope");`);

    this.addSql(`create table "calomir_scope_rule" ("id" uuid not null, "widget_id" uuid not null, "group_id" uuid not null, "scope" varchar(160) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_scope_rule_widget_id_index" on "calomir_scope_rule" ("widget_id");`);
    this.addSql(`create index "calomir_scope_rule_group_id_index" on "calomir_scope_rule" ("group_id");`);
    this.addSql(`alter table "calomir_scope_rule" add constraint "calomir_scope_rule_widget_id_group_id_scope_unique" unique ("widget_id", "group_id", "scope");`);

    this.addSql(`create table "calomir_linked_account" ("id" uuid not null, "user_id" uuid not null, "widget_id" uuid not null, "service_entry" uuid not null, "external_id" varchar(255) not null, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_linked_account_user_id_index" on "calomir_linked_account" ("user_id");`);
    this.addSql(`alter table "calomir_linked_account" add constraint "calomir_linked_account_user_id_widget_id_service_entry_unique" unique ("user_id", "widget_id", "service_entry");`);

    this.addSql(`create table "calomir_widget_group" ("id" uuid not null, "widget_id" uuid not null, "group_id" uuid not null, "rule" varchar(8) not null, "sources" boolean not null default false, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_group_group_id_index" on "calomir_widget_group" ("group_id");`);
    this.addSql(`alter table "calomir_widget_group" add constraint "calomir_widget_group_widget_id_group_id_unique" unique ("widget_id", "group_id");`);

    this.addSql(`create table "calomir_widget_package" ("id" varchar(64) not null, "version" varchar(32) not null, "manifest" jsonb not null, "enabled" boolean not null default false, "approved_version" varchar(32) null, "approved_by" uuid null, "approved_at" timestamptz null, "installed_by" uuid null, "installed_at" timestamptz not null, "source_repo" varchar(500) null, "sha256" varchar(64) null, primary key ("id"));`);

    this.addSql(`create table "calomir_widget_file" ("package_id" varchar(64) not null, "path" varchar(255) not null, "content_type" varchar(64) not null, "content" bytea not null, primary key ("package_id", "path"));`);

    this.addSql(`create table "calomir_widget_personal_source" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "name" varchar(64) not null, "kind" varchar(40) not null, "url" text not null, "secret_type" varchar(16) not null, "secret_cipher" text null, "created_at" timestamptz not null, "last_used_at" timestamptz null, "removed_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_personal_source_widget_id_index" on "calomir_widget_personal_source" ("widget_id");`);
    this.addSql(`create index "calomir_widget_personal_source_user_id_index" on "calomir_widget_personal_source" ("user_id");`);

    this.addSql(`create table "calomir_widget_storage" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "key" varchar(64) not null, "value" jsonb not null, "size" int not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_storage_user_id_index" on "calomir_widget_storage" ("user_id");`);
    this.addSql(`alter table "calomir_widget_storage" add constraint "calomir_widget_storage_widget_id_user_id_key_unique" unique ("widget_id", "user_id", "key");`);

    this.addSql(`create table "calomir_widget_user" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "rule" varchar(8) not null, "sources" boolean not null default false, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_user_user_id_index" on "calomir_widget_user" ("user_id");`);
    this.addSql(`alter table "calomir_widget_user" add constraint "calomir_widget_user_widget_id_user_id_unique" unique ("widget_id", "user_id");`);

    this.addSql(`alter table "calomir_group_edge" add constraint "calomir_group_edge_child_id_foreign" foreign key ("child_id") references "calomir_group" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_group_edge" add constraint "calomir_group_edge_parent_id_foreign" foreign key ("parent_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_group_password_policy" add constraint "calomir_group_password_policy_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on update cascade on delete cascade;`);

    this.addSql(`alter table "calomir_group_permission" add constraint "calomir_group_permission_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_menu_item" add constraint "calomir_menu_item_parent_id_foreign" foreign key ("parent_id") references "calomir_menu_item" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_menu_item_group" add constraint "calomir_menu_item_group_item_id_foreign" foreign key ("item_id") references "calomir_menu_item" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_menu_item_group" add constraint "calomir_menu_item_group_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_oidc_login_state" add constraint "calomir_oidc_login_state_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_idp_group_mapping" add constraint "calomir_idp_group_mapping_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_idp_group_mapping" add constraint "calomir_idp_group_mapping_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_session" add constraint "calomir_session_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_session" add constraint "calomir_session_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_menu_item_user" add constraint "calomir_menu_item_user_item_id_foreign" foreign key ("item_id") references "calomir_menu_item" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_menu_item_user" add constraint "calomir_menu_item_user_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_login_challenge" add constraint "calomir_login_challenge_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_group_member" add constraint "calomir_group_member_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_group_member" add constraint "calomir_group_member_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_email_token" add constraint "calomir_email_token_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_user_identity" add constraint "calomir_user_identity_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_user_identity" add constraint "calomir_user_identity_provider_id_foreign" foreign key ("provider_id") references "calomir_oidc_provider" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_user_mfa" add constraint "calomir_user_mfa_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on update cascade on delete cascade;`);

    this.addSql(`alter table "calomir_scope_rule_user" add constraint "calomir_scope_rule_user_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_scope_rule_user" add constraint "calomir_scope_rule_user_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_scope_rule" add constraint "calomir_scope_rule_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_scope_rule" add constraint "calomir_scope_rule_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_linked_account" add constraint "calomir_linked_account_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_linked_account" add constraint "calomir_linked_account_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_group" add constraint "calomir_widget_group_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_group" add constraint "calomir_widget_group_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_file" add constraint "calomir_widget_file_package_id_foreign" foreign key ("package_id") references "calomir_widget_package" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_personal_source" add constraint "calomir_widget_personal_source_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_personal_source" add constraint "calomir_widget_personal_source_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_storage" add constraint "calomir_widget_storage_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_storage" add constraint "calomir_widget_storage_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_user" add constraint "calomir_widget_user_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_user" add constraint "calomir_widget_user_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table "calomir_group_edge" drop constraint "calomir_group_edge_child_id_foreign";`);
    this.addSql(`alter table "calomir_group_edge" drop constraint "calomir_group_edge_parent_id_foreign";`);
    this.addSql(`alter table "calomir_group_password_policy" drop constraint "calomir_group_password_policy_group_id_foreign";`);
    this.addSql(`alter table "calomir_group_permission" drop constraint "calomir_group_permission_group_id_foreign";`);
    this.addSql(`alter table "calomir_menu_item_group" drop constraint "calomir_menu_item_group_group_id_foreign";`);
    this.addSql(`alter table "calomir_idp_group_mapping" drop constraint "calomir_idp_group_mapping_group_id_foreign";`);
    this.addSql(`alter table "calomir_group_member" drop constraint "calomir_group_member_group_id_foreign";`);
    this.addSql(`alter table "calomir_scope_rule" drop constraint "calomir_scope_rule_group_id_foreign";`);
    this.addSql(`alter table "calomir_widget_group" drop constraint "calomir_widget_group_group_id_foreign";`);
    this.addSql(`alter table "calomir_menu_item" drop constraint "calomir_menu_item_parent_id_foreign";`);
    this.addSql(`alter table "calomir_menu_item_group" drop constraint "calomir_menu_item_group_item_id_foreign";`);
    this.addSql(`alter table "calomir_menu_item_user" drop constraint "calomir_menu_item_user_item_id_foreign";`);
    this.addSql(`alter table "calomir_oidc_login_state" drop constraint "calomir_oidc_login_state_provider_id_foreign";`);
    this.addSql(`alter table "calomir_idp_group_mapping" drop constraint "calomir_idp_group_mapping_provider_id_foreign";`);
    this.addSql(`alter table "calomir_session" drop constraint "calomir_session_provider_id_foreign";`);
    this.addSql(`alter table "calomir_user_identity" drop constraint "calomir_user_identity_provider_id_foreign";`);
    this.addSql(`alter table "calomir_session" drop constraint "calomir_session_user_id_foreign";`);
    this.addSql(`alter table "calomir_menu_item_user" drop constraint "calomir_menu_item_user_user_id_foreign";`);
    this.addSql(`alter table "calomir_login_challenge" drop constraint "calomir_login_challenge_user_id_foreign";`);
    this.addSql(`alter table "calomir_group_member" drop constraint "calomir_group_member_user_id_foreign";`);
    this.addSql(`alter table "calomir_email_token" drop constraint "calomir_email_token_user_id_foreign";`);
    this.addSql(`alter table "calomir_user_identity" drop constraint "calomir_user_identity_user_id_foreign";`);
    this.addSql(`alter table "calomir_user_mfa" drop constraint "calomir_user_mfa_user_id_foreign";`);
    this.addSql(`alter table "calomir_scope_rule_user" drop constraint "calomir_scope_rule_user_user_id_foreign";`);
    this.addSql(`alter table "calomir_linked_account" drop constraint "calomir_linked_account_user_id_foreign";`);
    this.addSql(`alter table "calomir_widget_personal_source" drop constraint "calomir_widget_personal_source_user_id_foreign";`);
    this.addSql(`alter table "calomir_widget_storage" drop constraint "calomir_widget_storage_user_id_foreign";`);
    this.addSql(`alter table "calomir_widget_user" drop constraint "calomir_widget_user_user_id_foreign";`);
    this.addSql(`alter table "calomir_scope_rule_user" drop constraint "calomir_scope_rule_user_widget_id_foreign";`);
    this.addSql(`alter table "calomir_scope_rule" drop constraint "calomir_scope_rule_widget_id_foreign";`);
    this.addSql(`alter table "calomir_linked_account" drop constraint "calomir_linked_account_widget_id_foreign";`);
    this.addSql(`alter table "calomir_widget_group" drop constraint "calomir_widget_group_widget_id_foreign";`);
    this.addSql(`alter table "calomir_widget_personal_source" drop constraint "calomir_widget_personal_source_widget_id_foreign";`);
    this.addSql(`alter table "calomir_widget_storage" drop constraint "calomir_widget_storage_widget_id_foreign";`);
    this.addSql(`alter table "calomir_widget_user" drop constraint "calomir_widget_user_widget_id_foreign";`);
    this.addSql(`alter table "calomir_widget_file" drop constraint "calomir_widget_file_package_id_foreign";`);

    this.addSql(`drop table if exists "calomir_audit_event" cascade;`);
    this.addSql(`drop table if exists "calomir_icon" cascade;`);
    this.addSql(`drop table if exists "calomir_group" cascade;`);
    this.addSql(`drop table if exists "calomir_group_edge" cascade;`);
    this.addSql(`drop table if exists "calomir_group_password_policy" cascade;`);
    this.addSql(`drop table if exists "calomir_group_permission" cascade;`);
    this.addSql(`drop table if exists "calomir_theme" cascade;`);
    this.addSql(`drop table if exists "calomir_job" cascade;`);
    this.addSql(`drop table if exists "calomir_menu_item" cascade;`);
    this.addSql(`drop table if exists "calomir_menu_item_group" cascade;`);
    this.addSql(`drop table if exists "calomir_oidc_provider" cascade;`);
    this.addSql(`drop table if exists "calomir_oidc_login_state" cascade;`);
    this.addSql(`drop table if exists "calomir_idp_group_mapping" cascade;`);
    this.addSql(`drop table if exists "calomir_preference" cascade;`);
    this.addSql(`drop table if exists "calomir_repository" cascade;`);
    this.addSql(`drop table if exists "calomir_secret" cascade;`);
    this.addSql(`drop table if exists "calomir_system_state" cascade;`);
    this.addSql(`drop table if exists "calomir_theme_image" cascade;`);
    this.addSql(`drop table if exists "calomir_user" cascade;`);
    this.addSql(`drop table if exists "calomir_session" cascade;`);
    this.addSql(`drop table if exists "calomir_menu_item_user" cascade;`);
    this.addSql(`drop table if exists "calomir_login_challenge" cascade;`);
    this.addSql(`drop table if exists "calomir_group_member" cascade;`);
    this.addSql(`drop table if exists "calomir_email_token" cascade;`);
    this.addSql(`drop table if exists "calomir_user_identity" cascade;`);
    this.addSql(`drop table if exists "calomir_user_mfa" cascade;`);
    this.addSql(`drop table if exists "calomir_widget" cascade;`);
    this.addSql(`drop table if exists "calomir_scope_rule_user" cascade;`);
    this.addSql(`drop table if exists "calomir_scope_rule" cascade;`);
    this.addSql(`drop table if exists "calomir_linked_account" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_group" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_package" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_file" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_personal_source" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_storage" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_user" cascade;`);
  }

}
