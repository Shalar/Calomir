import { Migration } from '@mikro-orm/migrations';

export class Migration20261126052415_identity_and_graph extends Migration {

  name = 'Migration20261126052415_identity_and_graph';

  async up() {
    this.addSql(`create table \`calomir_group_edge\` (\`id\` text not null primary key, \`child_id\` text not null, \`parent_id\` text not null, constraint \`calomir_group_edge_child_id_foreign\` foreign key (\`child_id\`) references \`calomir_group\` (\`id\`) on delete cascade, constraint \`calomir_group_edge_parent_id_foreign\` foreign key (\`parent_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_group_edge_child_id_index\` on \`calomir_group_edge\` (\`child_id\`);`);
    this.addSql(`create index \`calomir_group_edge_parent_id_index\` on \`calomir_group_edge\` (\`parent_id\`);`);
    this.addSql(`create unique index \`calomir_group_edge_child_id_parent_id_unique\` on \`calomir_group_edge\` (\`child_id\`, \`parent_id\`);`);

    this.addSql(`create table \`calomir_oidc_provider\` (\`id\` text not null primary key, \`slug\` text not null, \`display_name\` text not null, \`issuer\` text not null, \`client_id\` text not null, \`client_secret_ciphertext\` text null, \`scopes\` text not null default 'openid profile email', \`groups_claim\` text not null default 'groups', \`username_claim\` text not null default 'preferred_username', \`enabled\` integer not null default true, \`allow_insecure_http\` integer not null default false, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_oidc_provider_slug_unique\` on \`calomir_oidc_provider\` (\`slug\`);`);

    this.addSql(`create table \`calomir_oidc_login_state\` (\`id\` text not null primary key, \`provider_id\` text not null, \`code_verifier\` text not null, \`nonce\` text not null, \`return_to\` text not null, \`expires_at\` datetime not null, constraint \`calomir_oidc_login_state_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_oidc_login_state_provider_id_index\` on \`calomir_oidc_login_state\` (\`provider_id\`);`);
    this.addSql(`create index \`calomir_oidc_login_state_expires_at_index\` on \`calomir_oidc_login_state\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_idp_group_mapping\` (\`id\` text not null primary key, \`provider_id\` text not null, \`external_group\` text not null, \`group_id\` text not null, constraint \`calomir_idp_group_mapping_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade, constraint \`calomir_idp_group_mapping_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_idp_group_mapping_provider_id_index\` on \`calomir_idp_group_mapping\` (\`provider_id\`);`);
    this.addSql(`create index \`calomir_idp_group_mapping_group_id_index\` on \`calomir_idp_group_mapping\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_idp_group_mapping_provider_id_external_group_group_id_unique\` on \`calomir_idp_group_mapping\` (\`provider_id\`, \`external_group\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_login_challenge\` (\`id\` text not null primary key, \`kind\` text not null, \`user_id\` text not null, \`attempts\` integer not null default 0, \`expires_at\` datetime not null, constraint \`calomir_login_challenge_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_login_challenge_user_id_index\` on \`calomir_login_challenge\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_login_challenge_expires_at_index\` on \`calomir_login_challenge\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_user_identity\` (\`id\` text not null primary key, \`user_id\` text not null, \`provider_id\` text not null, \`subject\` text not null, \`last_login_at\` datetime null, constraint \`calomir_user_identity_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade, constraint \`calomir_user_identity_provider_id_foreign\` foreign key (\`provider_id\`) references \`calomir_oidc_provider\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_user_identity_user_id_index\` on \`calomir_user_identity\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_user_identity_provider_id_index\` on \`calomir_user_identity\` (\`provider_id\`);`);
    this.addSql(`create unique index \`calomir_user_identity_provider_id_subject_unique\` on \`calomir_user_identity\` (\`provider_id\`, \`subject\`);`);

    this.addSql(`create table \`calomir_user_mfa\` (\`user_id\` text not null primary key, \`secret_ciphertext\` text not null, \`confirmed_at\` datetime null, \`recovery_code_hashes\` json not null, \`last_used_step\` integer null, constraint \`calomir_user_mfa_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on update cascade on delete cascade);`);

    this.addSql(`alter table \`calomir_session\` add column \`method\` text not null default 'local';`);
    this.addSql(`alter table \`calomir_session\` add column \`provider_id\` text null constraint \`calomir_session_provider_id_foreign\` references \`calomir_oidc_provider\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_session\` add column \`refresh_token_ciphertext\` text null;`);
    this.addSql(`alter table \`calomir_session\` add column \`idp_session_id\` text null;`);
    this.addSql(`alter table \`calomir_session\` add column \`idp_subject\` text null;`);
    this.addSql(`alter table \`calomir_session\` add column \`last_validated_at\` datetime null;`);
    this.addSql(`create index \`calomir_session_provider_id_index\` on \`calomir_session\` (\`provider_id\`);`);
    this.addSql(`create index \`calomir_session_idp_session_id_index\` on \`calomir_session\` (\`idp_session_id\`);`);
  }

  async down() {

    this.addSql(`drop table if exists \`calomir_group_edge\`;`);
    this.addSql(`drop table if exists \`calomir_oidc_provider\`;`);
    this.addSql(`drop table if exists \`calomir_oidc_login_state\`;`);
    this.addSql(`drop table if exists \`calomir_idp_group_mapping\`;`);
    this.addSql(`drop table if exists \`calomir_login_challenge\`;`);
    this.addSql(`drop table if exists \`calomir_user_identity\`;`);
    this.addSql(`drop table if exists \`calomir_user_mfa\`;`);

    this.addSql(`drop index \`calomir_session_provider_id_index\`;`);
    this.addSql(`drop index \`calomir_session_idp_session_id_index\`;`);
    this.addSql(`alter table \`calomir_session\` drop column \`method\`;`);
    this.addSql(`alter table \`calomir_session\` drop column \`provider_id\`;`);
    this.addSql(`alter table \`calomir_session\` drop column \`refresh_token_ciphertext\`;`);
    this.addSql(`alter table \`calomir_session\` drop column \`idp_session_id\`;`);
    this.addSql(`alter table \`calomir_session\` drop column \`idp_subject\`;`);
    this.addSql(`alter table \`calomir_session\` drop column \`last_validated_at\`;`);
  }

}
