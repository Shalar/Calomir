import { Migration } from '@mikro-orm/migrations';

export class Migration20261126042333_initial_schema extends Migration {

  name = 'Migration20261126042333_initial_schema';

  async up() {
    this.addSql(`create table \`calomir_audit_event\` (\`id\` varchar(36) not null, \`occurred_at\` datetime not null, \`actor_user_id\` varchar(36) null, \`actor_label\` varchar(256) not null, \`action\` varchar(128) not null, \`target\` varchar(256) null, \`details\` json null, \`ip_address\` varchar(64) null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_audit_event\` add index \`calomir_audit_event_occurred_at_index\` (\`occurred_at\`);`);
    this.addSql(`alter table \`calomir_audit_event\` add index \`calomir_audit_event_action_index\` (\`action\`);`);

    this.addSql(`create table \`calomir_group\` (\`id\` varchar(36) not null, \`key\` varchar(64) not null, \`name\` varchar(128) not null, \`description\` varchar(512) null, \`builtin\` tinyint(1) not null default false, \`created_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_group\` add unique \`calomir_group_key_unique\` (\`key\`);`);

    this.addSql(`create table \`calomir_group_permission\` (\`id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`permission\` varchar(128) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_group_permission\` add index \`calomir_group_permission_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_group_permission\` add unique \`calomir_group_permission_group_id_permission_unique\` (\`group_id\`, \`permission\`);`);

    this.addSql(`create table \`calomir_system_state\` (\`key\` varchar(128) not null, \`value\` json not null, \`updated_at\` datetime not null, primary key (\`key\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_user\` (\`id\` varchar(36) not null, \`username\` varchar(128) not null, \`display_name\` varchar(256) not null, \`email\` varchar(320) null, \`password_hash\` text null, \`source\` varchar(16) not null default 'local', \`disabled\` tinyint(1) not null default false, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_user\` add unique \`calomir_user_username_unique\` (\`username\`);`);

    this.addSql(`create table \`calomir_session\` (\`id\` varchar(64) not null, \`user_id\` varchar(36) not null, \`created_at\` datetime not null, \`expires_at\` datetime not null, \`last_seen_at\` datetime not null, \`ip_address\` varchar(64) null, \`user_agent\` varchar(512) null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_session\` add index \`calomir_session_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_session\` add index \`calomir_session_expires_at_index\` (\`expires_at\`);`);

    this.addSql(`create table \`calomir_group_member\` (\`id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`source\` varchar(16) not null default 'local', primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_group_member\` add index \`calomir_group_member_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_group_member\` add index \`calomir_group_member_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_group_member\` add unique \`calomir_group_member_group_id_user_id_source_unique\` (\`group_id\`, \`user_id\`, \`source\`);`);

    this.addSql(`alter table \`calomir_group_permission\` add constraint \`calomir_group_permission_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_session\` add constraint \`calomir_session_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_group_member\` add constraint \`calomir_group_member_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_group_member\` add constraint \`calomir_group_member_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_group_permission\` drop foreign key \`calomir_group_permission_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_group_member\` drop foreign key \`calomir_group_member_group_id_foreign\`;`);
    this.addSql(`alter table \`calomir_session\` drop foreign key \`calomir_session_user_id_foreign\`;`);
    this.addSql(`alter table \`calomir_group_member\` drop foreign key \`calomir_group_member_user_id_foreign\`;`);

    this.addSql(`drop table if exists \`calomir_audit_event\`;`);
    this.addSql(`drop table if exists \`calomir_group\`;`);
    this.addSql(`drop table if exists \`calomir_group_permission\`;`);
    this.addSql(`drop table if exists \`calomir_system_state\`;`);
    this.addSql(`drop table if exists \`calomir_user\`;`);
    this.addSql(`drop table if exists \`calomir_session\`;`);
    this.addSql(`drop table if exists \`calomir_group_member\`;`);
  }

}
