import { Migration } from '@mikro-orm/migrations';

export class Migration20261207111218_initial extends Migration {

  name = 'Migration20261207111218_initial';

  async up() {
    this.addSql(`create table \`calomir_audit_event\` (\`id\` varchar(36) not null, \`occurred_at\` datetime not null, \`actor_user_id\` varchar(36) null, \`actor_label\` varchar(256) not null, \`action\` varchar(128) not null, \`target\` varchar(256) null, \`details\` json null, \`ip_address\` varchar(64) null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_audit_event\` add index \`calomir_audit_event_occurred_at_index\` (\`occurred_at\`);`);
    this.addSql(`alter table \`calomir_audit_event\` add index \`calomir_audit_event_action_index\` (\`action\`);`);

    this.addSql(`create table \`calomir_icon\` (\`id\` varchar(36) not null, \`name\` varchar(64) not null, \`media_type\` varchar(64) not null, \`bytes\` longblob not null, \`size\` int not null, \`sha256\` varchar(64) not null, \`uploaded_by\` varchar(128) null, \`uploaded_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_icon\` add unique \`calomir_icon_name_unique\` (\`name\`);`);

    this.addSql(`create table \`calomir_group\` (\`id\` varchar(36) not null, \`key\` varchar(64) not null, \`name\` varchar(128) not null, \`description\` varchar(512) null, \`builtin\` tinyint(1) not null default false, \`created_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_group\` add unique \`calomir_group_key_unique\` (\`key\`);`);

    this.addSql(`create table \`calomir_group_edge\` (\`id\` varchar(36) not null, \`child_id\` varchar(36) not null, \`parent_id\` varchar(36) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_group_edge\` add index \`calomir_group_edge_child_id_index\` (\`child_id\`);`);
    this.addSql(`alter table \`calomir_group_edge\` add index \`calomir_group_edge_parent_id_index\` (\`parent_id\`);`);
    this.addSql(`alter table \`calomir_group_edge\` add unique \`calomir_group_edge_child_id_parent_id_unique\` (\`child_id\`, \`parent_id\`);`);

    this.addSql(`create table \`calomir_group_password_policy\` (\`group_id\` varchar(36) not null, \`policy\` json not null, \`updated_at\` datetime not null, primary key (\`group_id\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_group_permission\` (\`id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`permission\` varchar(128) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_group_permission\` add index \`calomir_group_permission_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_group_permission\` add unique \`calomir_group_permission_group_id_permission_unique\` (\`group_id\`, \`permission\`);`);

    this.addSql(`create table \`calomir_theme\` (\`name\` varchar(64) not null, \`display_name\` varchar(128) not null, \`document\` json not null, \`installed_by\` varchar(36) null, \`source_repo\` varchar(64) null, \`source_version\` varchar(32) null, \`installed_at\` datetime not null, primary key (\`name\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_job\` (\`key\` varchar(64) not null, \`enabled\` tinyint(1) not null default true, \`interval_hours\` int not null, \`next_run_at\` datetime not null, \`lease_until\` datetime null, \`lease_owner\` varchar(64) null, \`last_started_at\` datetime null, \`last_finished_at\` datetime null, \`last_status\` varchar(16) null, \`last_error\` varchar(500) null, \`last_result\` json null, \`updated_at\` datetime not null, primary key (\`key\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_menu_item\` (\`id\` varchar(36) not null, \`kind\` varchar(16) not null, \`parent_id\` varchar(36) null, \`position\` varchar(255) not null, \`label\` varchar(128) not null, \`url\` text null, \`ping_url\` text null, \`open_mode\` varchar(16) not null default 'frame', \`icon\` varchar(255) null, \`enabled\` tinyint(1) not null default true, \`frame_status\` varchar(16) null, \`version\` int not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_menu_item\` add index \`calomir_menu_item_parent_id_index\` (\`parent_id\`);`);

    this.addSql(`create table \`calomir_menu_item_group\` (\`id\` varchar(36) not null, \`item_id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`rule\` varchar(8) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_menu_item_group\` add index \`calomir_menu_item_group_item_id_index\` (\`item_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_group\` add index \`calomir_menu_item_group_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_group\` add unique \`calomir_menu_item_group_item_id_group_id_unique\` (\`item_id\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_oidc_provider\` (\`id\` varchar(36) not null, \`slug\` varchar(64) not null, \`display_name\` varchar(128) not null, \`issuer\` varchar(512) not null, \`client_id\` varchar(256) not null, \`client_secret_ciphertext\` text null, \`scopes\` varchar(512) not null default 'openid profile email', \`groups_claim\` varchar(128) not null default 'groups', \`username_claim\` varchar(128) not null default 'preferred_username', \`enabled\` tinyint(1) not null default true, \`position\` varchar(255) null, \`allow_insecure_http\` tinyint(1) not null default false, \`link_by_verified_email\` tinyint(1) not null default false, \`trust_emails\` tinyint(1) not null default false, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_oidc_provider\` add unique \`calomir_oidc_provider_slug_unique\` (\`slug\`);`);

    this.addSql(`create table \`calomir_oidc_login_state\` (\`id\` varchar(64) not null, \`provider_id\` varchar(36) not null, \`code_verifier\` text not null, \`nonce\` text not null, \`return_to\` varchar(512) not null, \`silent\` tinyint(1) not null default false, \`expires_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_oidc_login_state\` add index \`calomir_oidc_login_state_provider_id_index\` (\`provider_id\`);`);
    this.addSql(`alter table \`calomir_oidc_login_state\` add index \`calomir_oidc_login_state_expires_at_index\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_idp_group_mapping\` (\`id\` varchar(36) not null, \`provider_id\` varchar(36) not null, \`external_group\` varchar(255) not null, \`group_id\` varchar(36) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_idp_group_mapping\` add index \`calomir_idp_group_mapping_provider_id_index\` (\`provider_id\`);`);
    this.addSql(`alter table \`calomir_idp_group_mapping\` add index \`calomir_idp_group_mapping_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_idp_group_mapping\` add unique \`calomir_idp_group_mapping_provider_id_external_gro_ac419_unique\` (\`provider_id\`, \`external_group\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_preference\` (\`owner\` varchar(64) not null, \`key\` varchar(64) not null, \`value\` json not null, \`updated_at\` datetime not null, primary key (\`owner\`, \`key\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_repository\` (\`id\` varchar(64) not null, \`url\` varchar(500) not null, \`public_key\` varchar(100) not null, \`name\` varchar(128) not null, \`maintainer\` varchar(128) null, \`enabled\` tinyint(1) not null default true, \`index_bytes\` longblob null, \`index_signature\` varchar(128) null, \`index_updated_at\` datetime null, \`checked_at\` datetime null, \`last_error\` varchar(32) null, \`added_by\` varchar(36) null, \`added_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_repository\` add unique \`calomir_repository_url_unique\` (\`url\`);`);

    this.addSql(`create table \`calomir_secret\` (\`id\` varchar(36) not null, \`name\` varchar(128) not null, \`description\` varchar(500) not null default '', \`type\` varchar(16) not null default 'key', \`service\` varchar(40) not null, \`choices\` json null, \`value_cipher\` text not null, \`allowed_origins\` json not null, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_secret\` add unique \`calomir_secret_name_unique\` (\`name\`);`);

    this.addSql(`create table \`calomir_system_state\` (\`key\` varchar(128) not null, \`value\` json not null, \`updated_at\` datetime not null, primary key (\`key\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_theme_image\` (\`name\` varchar(128) not null, \`theme\` varchar(64) not null, \`media_type\` varchar(64) not null, \`bytes\` longblob not null, \`size\` int not null, \`sha256\` varchar(64) not null, \`updated_at\` datetime not null, primary key (\`name\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_theme_image\` add index \`calomir_theme_image_theme_index\` (\`theme\`);`);

    this.addSql(`create table \`calomir_user\` (\`id\` varchar(36) not null, \`username\` varchar(128) not null, \`display_name\` varchar(256) not null, \`email\` varchar(320) null, \`email_verified_at\` datetime null, \`password_hash\` text null, \`source\` varchar(16) not null default 'local', \`disabled\` tinyint(1) not null default false, \`password_change_required\` tinyint(1) not null default false, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_user\` add unique \`calomir_user_username_unique\` (\`username\`);`);

    this.addSql(`create table \`calomir_session\` (\`id\` varchar(64) not null, \`user_id\` varchar(36) not null, \`created_at\` datetime not null, \`expires_at\` datetime not null, \`last_seen_at\` datetime not null, \`ip_address\` varchar(64) null, \`user_agent\` varchar(512) null, \`method\` varchar(16) not null default 'local', \`provider_id\` varchar(36) null, \`refresh_token_ciphertext\` text null, \`id_token_ciphertext\` text null, \`idp_session_id\` varchar(255) null, \`idp_subject\` varchar(255) null, \`last_validated_at\` datetime null, \`preview_kind\` varchar(8) null, \`preview_target\` varchar(36) null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_session\` add index \`calomir_session_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_session\` add index \`calomir_session_expires_at_index\` (\`expires_at\`);`);
    this.addSql(`alter table \`calomir_session\` add index \`calomir_session_provider_id_index\` (\`provider_id\`);`);
    this.addSql(`alter table \`calomir_session\` add index \`calomir_session_idp_session_id_index\` (\`idp_session_id\`);`);

    this.addSql(`create table \`calomir_menu_item_user\` (\`id\` varchar(36) not null, \`item_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`rule\` varchar(8) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_menu_item_user\` add index \`calomir_menu_item_user_item_id_index\` (\`item_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_user\` add index \`calomir_menu_item_user_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_user\` add unique \`calomir_menu_item_user_item_id_user_id_unique\` (\`item_id\`, \`user_id\`);`);

    this.addSql(`create table \`calomir_login_challenge\` (\`id\` varchar(64) not null, \`kind\` varchar(16) not null, \`user_id\` varchar(36) not null, \`attempts\` int not null default 0, \`expires_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_login_challenge\` add index \`calomir_login_challenge_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_login_challenge\` add index \`calomir_login_challenge_expires_at_index\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_group_member\` (\`id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`source\` varchar(16) not null default 'local', primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_group_member\` add index \`calomir_group_member_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_group_member\` add index \`calomir_group_member_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_group_member\` add unique \`calomir_group_member_group_id_user_id_source_unique\` (\`group_id\`, \`user_id\`, \`source\`);`);

    this.addSql(`create table \`calomir_email_token\` (\`id\` varchar(36) not null, \`token_hash\` varchar(64) not null, \`user_id\` varchar(36) not null, \`purpose\` varchar(16) not null, \`email\` varchar(320) not null, \`binding_hash\` varchar(64) null, \`payload_ciphertext\` text null, \`expires_at\` datetime not null, \`used_at\` datetime null, \`created_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_email_token\` add unique \`calomir_email_token_token_hash_unique\` (\`token_hash\`);`);
    this.addSql(`alter table \`calomir_email_token\` add index \`calomir_email_token_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_email_token\` add index \`calomir_email_token_binding_hash_index\` (\`binding_hash\`);`);

    this.addSql(`create table \`calomir_user_identity\` (\`id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`provider_id\` varchar(36) not null, \`subject\` varchar(255) not null, \`last_login_at\` datetime null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_user_identity\` add index \`calomir_user_identity_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_user_identity\` add index \`calomir_user_identity_provider_id_index\` (\`provider_id\`);`);
    this.addSql(`alter table \`calomir_user_identity\` add unique \`calomir_user_identity_provider_id_subject_unique\` (\`provider_id\`, \`subject\`);`);

    this.addSql(`create table \`calomir_user_mfa\` (\`user_id\` varchar(36) not null, \`secret_ciphertext\` text not null, \`confirmed_at\` datetime null, \`recovery_code_hashes\` json not null, \`last_used_step\` int null, primary key (\`user_id\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_widget\` (\`id\` varchar(36) not null, \`type\` varchar(64) not null, \`title\` varchar(128) not null, \`enabled\` tinyint(1) not null default true, \`position\` varchar(255) not null, \`settings\` json not null, \`storage_per_user\` int null, \`storage_total\` int null, \`personal_max\` int null, \`personal_origins\` json null, \`version\` int not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget\` add index \`calomir_widget_type_index\` (\`type\`);`);

    this.addSql(`create table \`calomir_scope_rule_user\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`scope\` varchar(160) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add index \`calomir_scope_rule_user_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add index \`calomir_scope_rule_user_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add unique \`calomir_scope_rule_user_widget_id_user_id_scope_unique\` (\`widget_id\`, \`user_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_scope_rule\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`scope\` varchar(160) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_scope_rule\` add index \`calomir_scope_rule_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule\` add index \`calomir_scope_rule_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule\` add unique \`calomir_scope_rule_widget_id_group_id_scope_unique\` (\`widget_id\`, \`group_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_linked_account\` (\`id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`service_entry\` varchar(36) not null, \`external_id\` varchar(255) not null, \`created_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_linked_account\` add index \`calomir_linked_account_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_linked_account\` add index \`calomir_linked_account_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_linked_account\` add unique \`calomir_linked_account_user_id_widget_id_service_entry_unique\` (\`user_id\`, \`widget_id\`, \`service_entry\`);`);

    this.addSql(`create table \`calomir_widget_group\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`rule\` varchar(8) not null, \`sources\` tinyint(1) not null default false, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_group\` add index \`calomir_widget_group_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_group\` add index \`calomir_widget_group_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_widget_group\` add unique \`calomir_widget_group_widget_id_group_id_unique\` (\`widget_id\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_widget_package\` (\`id\` varchar(64) not null, \`version\` varchar(32) not null, \`manifest\` json not null, \`enabled\` tinyint(1) not null default false, \`approved_version\` varchar(32) null, \`approved_by\` varchar(36) null, \`approved_at\` datetime null, \`installed_by\` varchar(36) null, \`installed_at\` datetime not null, \`source_repo\` varchar(500) null, \`sha256\` varchar(64) null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_widget_file\` (\`package_id\` varchar(64) not null, \`path\` varchar(255) not null, \`content_type\` varchar(64) not null, \`content\` longblob not null, primary key (\`package_id\`, \`path\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_file\` add index \`calomir_widget_file_package_id_index\` (\`package_id\`);`);

    this.addSql(`create table \`calomir_widget_personal_source\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`name\` varchar(64) not null, \`kind\` varchar(40) not null, \`url\` text not null, \`secret_type\` varchar(16) not null, \`secret_cipher\` text null, \`created_at\` datetime not null, \`last_used_at\` datetime null, \`removed_at\` datetime null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_personal_source\` add index \`calomir_widget_personal_source_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_personal_source\` add index \`calomir_widget_personal_source_user_id_index\` (\`user_id\`);`);

    this.addSql(`create table \`calomir_widget_storage\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`key\` varchar(64) not null, \`value\` json not null, \`size\` int not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_storage\` add index \`calomir_widget_storage_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_storage\` add index \`calomir_widget_storage_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_widget_storage\` add unique \`calomir_widget_storage_widget_id_user_id_key_unique\` (\`widget_id\`, \`user_id\`, \`key\`);`);

    this.addSql(`create table \`calomir_widget_user\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`rule\` varchar(8) not null, \`sources\` tinyint(1) not null default false, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_user\` add index \`calomir_widget_user_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_user\` add index \`calomir_widget_user_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_widget_user\` add unique \`calomir_widget_user_widget_id_user_id_unique\` (\`widget_id\`, \`user_id\`);`);

    this.addSql(`alter table \`calomir_group_edge\` add constraint \`calomir_group_edge_child_id_foreign\` foreign key (\`child_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_group_edge\` add constraint \`calomir_group_edge_parent_id_foreign\` foreign key (\`parent_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_group_password_policy\` add constraint \`calomir_group_password_policy_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on update cascade on delete cascade;`);

    this.addSql(`alter table \`calomir_group_permission\` add constraint \`calomir_group_permission_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_menu_item\` add constraint \`calomir_menu_item_parent_id_foreign\` foreign key (\`parent_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_menu_item_group\` add constraint \`calomir_menu_item_group_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_menu_item_group\` add constraint \`calomir_menu_item_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_oidc_login_state\` add constraint \`calomir_oidc_login_state_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_idp_group_mapping\` add constraint \`calomir_idp_group_mapping_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_idp_group_mapping\` add constraint \`calomir_idp_group_mapping_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_session\` add constraint \`calomir_session_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_session\` add constraint \`calomir_session_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_menu_item_user\` add constraint \`calomir_menu_item_user_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_menu_item_user\` add constraint \`calomir_menu_item_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_login_challenge\` add constraint \`calomir_login_challenge_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_group_member\` add constraint \`calomir_group_member_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_group_member\` add constraint \`calomir_group_member_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_email_token\` add constraint \`calomir_email_token_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_user_identity\` add constraint \`calomir_user_identity_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_user_identity\` add constraint \`calomir_user_identity_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_user_mfa\` add constraint \`calomir_user_mfa_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on update cascade on delete cascade;`);

    this.addSql(`alter table \`calomir_scope_rule_user\` add constraint \`calomir_scope_rule_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add constraint \`calomir_scope_rule_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_scope_rule\` add constraint \`calomir_scope_rule_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_scope_rule\` add constraint \`calomir_scope_rule_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_linked_account\` add constraint \`calomir_linked_account_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_linked_account\` add constraint \`calomir_linked_account_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_group\` add constraint \`calomir_widget_group_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_group\` add constraint \`calomir_widget_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_file\` add constraint \`calomir_widget_file_package_id_foreign\` foreign key (\`package_id\`) references \`calomir_widget_package\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_personal_source\` add constraint \`calomir_widget_personal_source_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_personal_source\` add constraint \`calomir_widget_personal_source_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_storage\` add constraint \`calomir_widget_storage_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_storage\` add constraint \`calomir_widget_storage_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_user\` add constraint \`calomir_widget_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_user\` add constraint \`calomir_widget_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_group_edge\` drop foreign key \`calomir_group_edge_child_id_foreign\`;`);
    this.addSql(`alter table \`calomir_group_edge\` drop foreign key \`calomir_group_edge_parent_id_foreign\`;`);
    this.addSql(`alter table \`calomir_group_password_policy\` drop foreign key \`calomir_group_password_policy_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_group_permission\` drop foreign key \`calomir_group_permission_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_menu_item_group\` drop foreign key \`calomir_menu_item_group_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_idp_group_mapping\` drop foreign key \`calomir_idp_group_mapping_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_group_member\` drop foreign key \`calomir_group_member_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_scope_rule\` drop foreign key \`calomir_scope_rule_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_group\` drop foreign key \`calomir_widget_group_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_menu_item\` drop foreign key \`calomir_menu_item_parent_id_foreign\`;`);
    this.addSql(`alter table \`calomir_menu_item_group\` drop foreign key \`calomir_menu_item_group_item_id_foreign\`;`);
    this.addSql(`alter table \`calomir_menu_item_user\` drop foreign key \`calomir_menu_item_user_item_id_foreign\`;`);
    this.addSql(`alter table \`calomir_oidc_login_state\` drop foreign key \`calomir_oidc_login_state_provider_id_foreign\`;`);
    this.addSql(`alter table \`calomir_idp_group_mapping\` drop foreign key \`calomir_idp_group_mapping_provider_id_foreign\`;`);
    this.addSql(`alter table \`calomir_session\` drop foreign key \`calomir_session_provider_id_foreign\`;`);
    this.addSql(`alter table \`calomir_user_identity\` drop foreign key \`calomir_user_identity_provider_id_foreign\`;`);
    this.addSql(`alter table \`calomir_session\` drop foreign key \`calomir_session_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_menu_item_user\` drop foreign key \`calomir_menu_item_user_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_login_challenge\` drop foreign key \`calomir_login_challenge_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_group_member\` drop foreign key \`calomir_group_member_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_email_token\` drop foreign key \`calomir_email_token_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_user_identity\` drop foreign key \`calomir_user_identity_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_user_mfa\` drop foreign key \`calomir_user_mfa_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_scope_rule_user\` drop foreign key \`calomir_scope_rule_user_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_linked_account\` drop foreign key \`calomir_linked_account_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_personal_source\` drop foreign key \`calomir_widget_personal_source_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_storage\` drop foreign key \`calomir_widget_storage_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_user\` drop foreign key \`calomir_widget_user_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_scope_rule_user\` drop foreign key \`calomir_scope_rule_user_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_scope_rule\` drop foreign key \`calomir_scope_rule_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_linked_account\` drop foreign key \`calomir_linked_account_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_group\` drop foreign key \`calomir_widget_group_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_personal_source\` drop foreign key \`calomir_widget_personal_source_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_storage\` drop foreign key \`calomir_widget_storage_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_user\` drop foreign key \`calomir_widget_user_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_file\` drop foreign key \`calomir_widget_file_package_id_foreign\`;`);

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
