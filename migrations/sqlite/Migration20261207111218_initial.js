import { Migration } from '@mikro-orm/migrations';

export class Migration20261207111218_initial extends Migration {

  name = 'Migration20261207111218_initial';

  async up() {
    this.addSql(`create table \`calomir_audit_event\` (\`id\` text not null primary key, \`occurred_at\` datetime not null, \`actor_user_id\` text null, \`actor_label\` text not null, \`action\` text not null, \`target\` text null, \`details\` json null, \`ip_address\` text null);`);
    this.addSql(`create index \`calomir_audit_event_occurred_at_index\` on \`calomir_audit_event\` (\`occurred_at\`);`);
    this.addSql(`create index \`calomir_audit_event_action_index\` on \`calomir_audit_event\` (\`action\`);`);

    this.addSql(`create table \`calomir_icon\` (\`id\` text not null primary key, \`name\` text not null, \`media_type\` text not null, \`bytes\` blob not null, \`size\` integer not null, \`sha256\` text not null, \`uploaded_by\` text null, \`uploaded_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_icon_name_unique\` on \`calomir_icon\` (\`name\`);`);

    this.addSql(`create table \`calomir_group\` (\`id\` text not null primary key, \`key\` text not null, \`name\` text not null, \`description\` text null, \`builtin\` integer not null default false, \`created_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_group_key_unique\` on \`calomir_group\` (\`key\`);`);

    this.addSql(`create table \`calomir_group_edge\` (\`id\` text not null primary key, \`child_id\` text not null, \`parent_id\` text not null, constraint \`calomir_group_edge_child_id_foreign\` foreign key (\`child_id\`) references \`calomir_group\` (\`id\`) on delete cascade, constraint \`calomir_group_edge_parent_id_foreign\` foreign key (\`parent_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_group_edge_child_id_index\` on \`calomir_group_edge\` (\`child_id\`);`);
    this.addSql(`create index \`calomir_group_edge_parent_id_index\` on \`calomir_group_edge\` (\`parent_id\`);`);
    this.addSql(`create unique index \`calomir_group_edge_child_id_parent_id_unique\` on \`calomir_group_edge\` (\`child_id\`, \`parent_id\`);`);

    this.addSql(`create table \`calomir_group_password_policy\` (\`group_id\` text not null primary key, \`policy\` json not null, \`updated_at\` datetime not null, constraint \`calomir_group_password_policy_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on update cascade on delete cascade);`);

    this.addSql(`create table \`calomir_group_permission\` (\`id\` text not null primary key, \`group_id\` text not null, \`permission\` text not null, constraint \`calomir_group_permission_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_group_permission_group_id_index\` on \`calomir_group_permission\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_group_permission_group_id_permission_unique\` on \`calomir_group_permission\` (\`group_id\`, \`permission\`);`);

    this.addSql(`create table \`calomir_theme\` (\`name\` text not null primary key, \`display_name\` text not null, \`document\` json not null, \`installed_by\` text null, \`source_repo\` text null, \`source_version\` text null, \`installed_at\` datetime not null);`);

    this.addSql(`create table \`calomir_job\` (\`key\` text not null primary key, \`enabled\` integer not null default true, \`interval_hours\` integer not null, \`next_run_at\` datetime not null, \`lease_until\` datetime null, \`lease_owner\` text null, \`last_started_at\` datetime null, \`last_finished_at\` datetime null, \`last_status\` text null, \`last_error\` text null, \`last_result\` json null, \`updated_at\` datetime not null);`);

    this.addSql(`create table \`calomir_menu_item\` (\`id\` text not null primary key, \`kind\` text not null, \`parent_id\` text null, \`position\` text not null, \`label\` text not null, \`url\` text null, \`ping_url\` text null, \`open_mode\` text not null default 'frame', \`icon\` text null, \`enabled\` integer not null default true, \`frame_status\` text null, \`version\` integer not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null, constraint \`calomir_menu_item_parent_id_foreign\` foreign key (\`parent_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_menu_item_parent_id_index\` on \`calomir_menu_item\` (\`parent_id\`);`);

    this.addSql(`create table \`calomir_menu_item_group\` (\`id\` text not null primary key, \`item_id\` text not null, \`group_id\` text not null, \`rule\` text not null, constraint \`calomir_menu_item_group_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade, constraint \`calomir_menu_item_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_menu_item_group_item_id_index\` on \`calomir_menu_item_group\` (\`item_id\`);`);
    this.addSql(`create index \`calomir_menu_item_group_group_id_index\` on \`calomir_menu_item_group\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_menu_item_group_item_id_group_id_unique\` on \`calomir_menu_item_group\` (\`item_id\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_oidc_provider\` (\`id\` text not null primary key, \`slug\` text not null, \`display_name\` text not null, \`issuer\` text not null, \`client_id\` text not null, \`client_secret_ciphertext\` text null, \`scopes\` text not null default 'openid profile email', \`groups_claim\` text not null default 'groups', \`username_claim\` text not null default 'preferred_username', \`enabled\` integer not null default true, \`position\` text null, \`allow_insecure_http\` integer not null default false, \`link_by_verified_email\` integer not null default false, \`trust_emails\` integer not null default false, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_oidc_provider_slug_unique\` on \`calomir_oidc_provider\` (\`slug\`);`);

    this.addSql(`create table \`calomir_oidc_login_state\` (\`id\` text not null primary key, \`provider_id\` text not null, \`code_verifier\` text not null, \`nonce\` text not null, \`return_to\` text not null, \`silent\` integer not null default false, \`expires_at\` datetime not null, constraint \`calomir_oidc_login_state_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_oidc_login_state_provider_id_index\` on \`calomir_oidc_login_state\` (\`provider_id\`);`);
    this.addSql(`create index \`calomir_oidc_login_state_expires_at_index\` on \`calomir_oidc_login_state\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_idp_group_mapping\` (\`id\` text not null primary key, \`provider_id\` text not null, \`external_group\` text not null, \`group_id\` text not null, constraint \`calomir_idp_group_mapping_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade, constraint \`calomir_idp_group_mapping_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_idp_group_mapping_provider_id_index\` on \`calomir_idp_group_mapping\` (\`provider_id\`);`);
    this.addSql(`create index \`calomir_idp_group_mapping_group_id_index\` on \`calomir_idp_group_mapping\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_idp_group_mapping_provider_id_external_group_group_id_unique\` on \`calomir_idp_group_mapping\` (\`provider_id\`, \`external_group\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_preference\` (\`owner\` text not null, \`key\` text not null, \`value\` json not null, \`updated_at\` datetime not null, primary key (\`owner\`, \`key\`));`);

    this.addSql(`create table \`calomir_repository\` (\`id\` text not null primary key, \`url\` text not null, \`public_key\` text not null, \`name\` text not null, \`maintainer\` text null, \`enabled\` integer not null default true, \`index_bytes\` blob null, \`index_signature\` text null, \`index_updated_at\` datetime null, \`checked_at\` datetime null, \`last_error\` text null, \`added_by\` text null, \`added_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_repository_url_unique\` on \`calomir_repository\` (\`url\`);`);

    this.addSql(`create table \`calomir_secret\` (\`id\` text not null primary key, \`name\` text not null, \`description\` text not null default '', \`type\` text not null default 'key', \`service\` text not null, \`choices\` json null, \`value_cipher\` text not null, \`allowed_origins\` json not null, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_secret_name_unique\` on \`calomir_secret\` (\`name\`);`);

    this.addSql(`create table \`calomir_system_state\` (\`key\` text not null primary key, \`value\` json not null, \`updated_at\` datetime not null);`);

    this.addSql(`create table \`calomir_theme_image\` (\`name\` text not null primary key, \`theme\` text not null, \`media_type\` text not null, \`bytes\` blob not null, \`size\` integer not null, \`sha256\` text not null, \`updated_at\` datetime not null);`);
    this.addSql(`create index \`calomir_theme_image_theme_index\` on \`calomir_theme_image\` (\`theme\`);`);

    this.addSql(`create table \`calomir_user\` (\`id\` text not null primary key, \`username\` text not null, \`display_name\` text not null, \`email\` text null, \`email_verified_at\` datetime null, \`password_hash\` text null, \`source\` text not null default 'local', \`disabled\` integer not null default false, \`password_change_required\` integer not null default false, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_user_username_unique\` on \`calomir_user\` (\`username\`);`);

    this.addSql(`create table \`calomir_session\` (\`id\` text not null primary key, \`user_id\` text not null, \`created_at\` datetime not null, \`expires_at\` datetime not null, \`last_seen_at\` datetime not null, \`ip_address\` text null, \`user_agent\` text null, \`method\` text not null default 'local', \`provider_id\` text null, \`refresh_token_ciphertext\` text null, \`id_token_ciphertext\` text null, \`idp_session_id\` text null, \`idp_subject\` text null, \`last_validated_at\` datetime null, \`preview_kind\` text null, \`preview_target\` text null, constraint \`calomir_session_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade, constraint \`calomir_session_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_session_user_id_index\` on \`calomir_session\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_session_expires_at_index\` on \`calomir_session\` (\`expires_at\`);`);
    this.addSql(`create index \`calomir_session_provider_id_index\` on \`calomir_session\` (\`provider_id\`);`);
    this.addSql(`create index \`calomir_session_idp_session_id_index\` on \`calomir_session\` (\`idp_session_id\`);`);

    this.addSql(`create table \`calomir_menu_item_user\` (\`id\` text not null primary key, \`item_id\` text not null, \`user_id\` text not null, \`rule\` text not null, constraint \`calomir_menu_item_user_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade, constraint \`calomir_menu_item_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_menu_item_user_item_id_index\` on \`calomir_menu_item_user\` (\`item_id\`);`);
    this.addSql(`create index \`calomir_menu_item_user_user_id_index\` on \`calomir_menu_item_user\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_menu_item_user_item_id_user_id_unique\` on \`calomir_menu_item_user\` (\`item_id\`, \`user_id\`);`);

    this.addSql(`create table \`calomir_login_challenge\` (\`id\` text not null primary key, \`kind\` text not null, \`user_id\` text not null, \`attempts\` integer not null default 0, \`expires_at\` datetime not null, constraint \`calomir_login_challenge_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_login_challenge_user_id_index\` on \`calomir_login_challenge\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_login_challenge_expires_at_index\` on \`calomir_login_challenge\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_group_member\` (\`id\` text not null primary key, \`group_id\` text not null, \`user_id\` text not null, \`source\` text not null default 'local', constraint \`calomir_group_member_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade, constraint \`calomir_group_member_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_group_member_group_id_index\` on \`calomir_group_member\` (\`group_id\`);`);
    this.addSql(`create index \`calomir_group_member_user_id_index\` on \`calomir_group_member\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_group_member_group_id_user_id_source_unique\` on \`calomir_group_member\` (\`group_id\`, \`user_id\`, \`source\`);`);

    this.addSql(`create table \`calomir_email_token\` (\`id\` text not null primary key, \`token_hash\` text not null, \`user_id\` text not null, \`purpose\` text not null, \`email\` text not null, \`binding_hash\` text null, \`payload_ciphertext\` text null, \`expires_at\` datetime not null, \`used_at\` datetime null, \`created_at\` datetime not null, constraint \`calomir_email_token_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create unique index \`calomir_email_token_token_hash_unique\` on \`calomir_email_token\` (\`token_hash\`);`);
    this.addSql(`create index \`calomir_email_token_user_id_index\` on \`calomir_email_token\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_email_token_binding_hash_index\` on \`calomir_email_token\` (\`binding_hash\`);`);

    this.addSql(`create table \`calomir_user_identity\` (\`id\` text not null primary key, \`user_id\` text not null, \`provider_id\` text not null, \`subject\` text not null, \`last_login_at\` datetime null, constraint \`calomir_user_identity_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade, constraint \`calomir_user_identity_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_user_identity_user_id_index\` on \`calomir_user_identity\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_user_identity_provider_id_index\` on \`calomir_user_identity\` (\`provider_id\`);`);
    this.addSql(`create unique index \`calomir_user_identity_provider_id_subject_unique\` on \`calomir_user_identity\` (\`provider_id\`, \`subject\`);`);

    this.addSql(`create table \`calomir_user_mfa\` (\`user_id\` text not null primary key, \`secret_ciphertext\` text not null, \`confirmed_at\` datetime null, \`recovery_code_hashes\` json not null, \`last_used_step\` integer null, constraint \`calomir_user_mfa_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on update cascade on delete cascade);`);

    this.addSql(`create table \`calomir_widget\` (\`id\` text not null primary key, \`type\` text not null, \`title\` text not null, \`enabled\` integer not null default true, \`position\` text not null, \`settings\` json not null, \`storage_per_user\` integer null, \`storage_total\` integer null, \`personal_max\` integer null, \`personal_origins\` json null, \`version\` integer not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create index \`calomir_widget_type_index\` on \`calomir_widget\` (\`type\`);`);

    this.addSql(`create table \`calomir_scope_rule_user\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`scope\` text not null, constraint \`calomir_scope_rule_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_scope_rule_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_scope_rule_user_widget_id_index\` on \`calomir_scope_rule_user\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_scope_rule_user_user_id_index\` on \`calomir_scope_rule_user\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_scope_rule_user_widget_id_user_id_scope_unique\` on \`calomir_scope_rule_user\` (\`widget_id\`, \`user_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_scope_rule\` (\`id\` text not null primary key, \`widget_id\` text not null, \`group_id\` text not null, \`scope\` text not null, constraint \`calomir_scope_rule_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_scope_rule_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_scope_rule_widget_id_index\` on \`calomir_scope_rule\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_scope_rule_group_id_index\` on \`calomir_scope_rule\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_scope_rule_widget_id_group_id_scope_unique\` on \`calomir_scope_rule\` (\`widget_id\`, \`group_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_linked_account\` (\`id\` text not null primary key, \`user_id\` text not null, \`widget_id\` text not null, \`service_entry\` text not null, \`external_id\` text not null, \`created_at\` datetime not null, constraint \`calomir_linked_account_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade, constraint \`calomir_linked_account_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_linked_account_user_id_index\` on \`calomir_linked_account\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_linked_account_widget_id_index\` on \`calomir_linked_account\` (\`widget_id\`);`);
    this.addSql(`create unique index \`calomir_linked_account_user_id_widget_id_service_entry_unique\` on \`calomir_linked_account\` (\`user_id\`, \`widget_id\`, \`service_entry\`);`);

    this.addSql(`create table \`calomir_widget_group\` (\`id\` text not null primary key, \`widget_id\` text not null, \`group_id\` text not null, \`rule\` text not null, \`sources\` integer not null default false, constraint \`calomir_widget_group_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_group_widget_id_index\` on \`calomir_widget_group\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_group_group_id_index\` on \`calomir_widget_group\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_widget_group_widget_id_group_id_unique\` on \`calomir_widget_group\` (\`widget_id\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_widget_package\` (\`id\` text not null primary key, \`version\` text not null, \`manifest\` json not null, \`enabled\` integer not null default false, \`approved_version\` text null, \`approved_by\` text null, \`approved_at\` datetime null, \`installed_by\` text null, \`installed_at\` datetime not null, \`source_repo\` text null, \`sha256\` text null);`);

    this.addSql(`create table \`calomir_widget_file\` (\`package_id\` text not null, \`path\` text not null, \`content_type\` text not null, \`content\` blob not null, primary key (\`package_id\`, \`path\`), constraint \`calomir_widget_file_package_id_foreign\` foreign key (\`package_id\`) references \`calomir_widget_package\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_file_package_id_index\` on \`calomir_widget_file\` (\`package_id\`);`);

    this.addSql(`create table \`calomir_widget_personal_source\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`name\` text not null, \`kind\` text not null, \`url\` text not null, \`secret_type\` text not null, \`secret_cipher\` text null, \`created_at\` datetime not null, \`last_used_at\` datetime null, \`removed_at\` datetime null, constraint \`calomir_widget_personal_source_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_personal_source_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_personal_source_widget_id_index\` on \`calomir_widget_personal_source\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_personal_source_user_id_index\` on \`calomir_widget_personal_source\` (\`user_id\`);`);

    this.addSql(`create table \`calomir_widget_storage\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`key\` text not null, \`value\` json not null, \`size\` integer not null, \`updated_at\` datetime not null, constraint \`calomir_widget_storage_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_storage_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_storage_widget_id_index\` on \`calomir_widget_storage\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_storage_user_id_index\` on \`calomir_widget_storage\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_widget_storage_widget_id_user_id_key_unique\` on \`calomir_widget_storage\` (\`widget_id\`, \`user_id\`, \`key\`);`);

    this.addSql(`create table \`calomir_widget_user\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`rule\` text not null, \`sources\` integer not null default false, constraint \`calomir_widget_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_user_widget_id_index\` on \`calomir_widget_user\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_user_user_id_index\` on \`calomir_widget_user\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_widget_user_widget_id_user_id_unique\` on \`calomir_widget_user\` (\`widget_id\`, \`user_id\`);`);
  }

  async down() {

    this.addSql(`drop table if exists \`calomir_audit_event\`;`);
    this.addSql(`drop table if exists \`calomir_icon\`;`);
    this.addSql(`drop table if exists \`calomir_group\`;`);
    this.addSql(`drop table if exists \`calomir_group_edge\`;`);
    this.addSql(`drop table if exists \`calomir_group_password_policy\`;`);
    this.addSql(`drop table if exists \`calomir_group_permission\`;`);
    this.addSql(`drop table if exists \`calomir_theme\`;`);
    this.addSql(`drop table if exists \`calomir_job\`;`);
    this.addSql(`drop table if exists \`calomir_menu_item\`;`);
    this.addSql(`drop table if exists \`calomir_menu_item_group\`;`);
    this.addSql(`drop table if exists \`calomir_oidc_provider\`;`);
    this.addSql(`drop table if exists \`calomir_oidc_login_state\`;`);
    this.addSql(`drop table if exists \`calomir_idp_group_mapping\`;`);
    this.addSql(`drop table if exists \`calomir_preference\`;`);
    this.addSql(`drop table if exists \`calomir_repository\`;`);
    this.addSql(`drop table if exists \`calomir_secret\`;`);
    this.addSql(`drop table if exists \`calomir_system_state\`;`);
    this.addSql(`drop table if exists \`calomir_theme_image\`;`);
    this.addSql(`drop table if exists \`calomir_user\`;`);
    this.addSql(`drop table if exists \`calomir_session\`;`);
    this.addSql(`drop table if exists \`calomir_menu_item_user\`;`);
    this.addSql(`drop table if exists \`calomir_login_challenge\`;`);
    this.addSql(`drop table if exists \`calomir_group_member\`;`);
    this.addSql(`drop table if exists \`calomir_email_token\`;`);
    this.addSql(`drop table if exists \`calomir_user_identity\`;`);
    this.addSql(`drop table if exists \`calomir_user_mfa\`;`);
    this.addSql(`drop table if exists \`calomir_widget\`;`);
    this.addSql(`drop table if exists \`calomir_scope_rule_user\`;`);
    this.addSql(`drop table if exists \`calomir_scope_rule\`;`);
    this.addSql(`drop table if exists \`calomir_linked_account\`;`);
    this.addSql(`drop table if exists \`calomir_widget_group\`;`);
    this.addSql(`drop table if exists \`calomir_widget_package\`;`);
    this.addSql(`drop table if exists \`calomir_widget_file\`;`);
    this.addSql(`drop table if exists \`calomir_widget_personal_source\`;`);
    this.addSql(`drop table if exists \`calomir_widget_storage\`;`);
    this.addSql(`drop table if exists \`calomir_widget_user\`;`);
  }

}
