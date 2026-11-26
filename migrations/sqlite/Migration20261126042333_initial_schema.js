import { Migration } from '@mikro-orm/migrations';

export class Migration20261126042333_initial_schema extends Migration {

  name = 'Migration20261126042333_initial_schema';

  async up() {
    this.addSql(`create table \`calomir_audit_event\` (\`id\` text not null primary key, \`occurred_at\` datetime not null, \`actor_user_id\` text null, \`actor_label\` text not null, \`action\` text not null, \`target\` text null, \`details\` json null, \`ip_address\` text null);`);
    this.addSql(`create index \`calomir_audit_event_occurred_at_index\` on \`calomir_audit_event\` (\`occurred_at\`);`);
    this.addSql(`create index \`calomir_audit_event_action_index\` on \`calomir_audit_event\` (\`action\`);`);

    this.addSql(`create table \`calomir_group\` (\`id\` text not null primary key, \`key\` text not null, \`name\` text not null, \`description\` text null, \`builtin\` integer not null default false, \`created_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_group_key_unique\` on \`calomir_group\` (\`key\`);`);

    this.addSql(`create table \`calomir_group_permission\` (\`id\` text not null primary key, \`group_id\` text not null, \`permission\` text not null, constraint \`calomir_group_permission_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_group_permission_group_id_index\` on \`calomir_group_permission\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_group_permission_group_id_permission_unique\` on \`calomir_group_permission\` (\`group_id\`, \`permission\`);`);

    this.addSql(`create table \`calomir_system_state\` (\`key\` text not null primary key, \`value\` json not null, \`updated_at\` datetime not null);`);

    this.addSql(`create table \`calomir_user\` (\`id\` text not null primary key, \`username\` text not null, \`display_name\` text not null, \`email\` text null, \`password_hash\` text null, \`source\` text not null default 'local', \`disabled\` integer not null default false, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_user_username_unique\` on \`calomir_user\` (\`username\`);`);

    this.addSql(`create table \`calomir_session\` (\`id\` text not null primary key, \`user_id\` text not null, \`created_at\` datetime not null, \`expires_at\` datetime not null, \`last_seen_at\` datetime not null, \`ip_address\` text null, \`user_agent\` text null, constraint \`calomir_session_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_session_user_id_index\` on \`calomir_session\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_session_expires_at_index\` on \`calomir_session\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_group_member\` (\`id\` text not null primary key, \`group_id\` text not null, \`user_id\` text not null, \`source\` text not null default 'local', constraint \`calomir_group_member_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade, constraint \`calomir_group_member_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_group_member_group_id_index\` on \`calomir_group_member\` (\`group_id\`);`);
    this.addSql(`create index \`calomir_group_member_user_id_index\` on \`calomir_group_member\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_group_member_group_id_user_id_source_unique\` on \`calomir_group_member\` (\`group_id\`, \`user_id\`, \`source\`);`);
  }

  async down() {

    this.addSql(`drop table if exists \`calomir_audit_event\`;`);
    this.addSql(`drop table if exists \`calomir_group\`;`);
    this.addSql(`drop table if exists \`calomir_group_permission\`;`);
    this.addSql(`drop table if exists \`calomir_system_state\`;`);
    this.addSql(`drop table if exists \`calomir_user\`;`);
    this.addSql(`drop table if exists \`calomir_session\`;`);
    this.addSql(`drop table if exists \`calomir_group_member\`;`);
  }

}
