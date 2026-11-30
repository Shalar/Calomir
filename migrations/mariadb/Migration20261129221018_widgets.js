import { Migration } from '@mikro-orm/migrations';

export class Migration20261129221018_widgets extends Migration {

  name = 'Migration20261129221018_widgets';

  async up() {
    this.addSql(`create table \`calomir_secret\` (\`id\` varchar(36) not null, \`name\` varchar(128) not null, \`description\` varchar(500) not null default '', \`value_cipher\` text not null, \`allowed_origins\` json not null, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_secret\` add unique \`calomir_secret_name_unique\` (\`name\`);`);

    this.addSql(`create table \`calomir_widget\` (\`id\` varchar(36) not null, \`type\` varchar(64) not null, \`title\` varchar(128) not null, \`enabled\` tinyint(1) not null default true, \`position\` varchar(255) not null, \`settings\` json not null, \`version\` int not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget\` add index \`calomir_widget_type_index\` (\`type\`);`);

    this.addSql(`create table \`calomir_scope_rule\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`scope\` varchar(160) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_scope_rule\` add index \`calomir_scope_rule_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule\` add index \`calomir_scope_rule_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule\` add unique \`calomir_scope_rule_widget_id_group_id_scope_unique\` (\`widget_id\`, \`group_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_linked_account\` (\`id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`service_entry\` varchar(36) not null, \`external_id\` varchar(255) not null, \`created_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_linked_account\` add index \`calomir_linked_account_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_linked_account\` add index \`calomir_linked_account_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_linked_account\` add unique \`calomir_linked_account_user_id_widget_id_service_entry_unique\` (\`user_id\`, \`widget_id\`, \`service_entry\`);`);

    this.addSql(`create table \`calomir_widget_group\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`rule\` varchar(8) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_group\` add index \`calomir_widget_group_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_group\` add index \`calomir_widget_group_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_widget_group\` add unique \`calomir_widget_group_widget_id_group_id_unique\` (\`widget_id\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_widget_package\` (\`id\` varchar(64) not null, \`version\` varchar(32) not null, \`manifest\` json not null, \`builtin\` tinyint(1) not null default false, \`enabled\` tinyint(1) not null default false, \`approved_version\` varchar(32) null, \`approved_by\` varchar(36) null, \`approved_at\` datetime null, \`installed_by\` varchar(36) null, \`installed_at\` datetime not null, \`source_repo\` varchar(500) null, \`sha256\` varchar(64) null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_widget_file\` (\`package_id\` varchar(64) not null, \`path\` varchar(255) not null, \`content_type\` varchar(64) not null, \`content\` longblob not null, primary key (\`package_id\`, \`path\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_file\` add index \`calomir_widget_file_package_id_index\` (\`package_id\`);`);

    this.addSql(`alter table \`calomir_scope_rule\` add constraint \`calomir_scope_rule_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_scope_rule\` add constraint \`calomir_scope_rule_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_linked_account\` add constraint \`calomir_linked_account_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_linked_account\` add constraint \`calomir_linked_account_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_group\` add constraint \`calomir_widget_group_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_group\` add constraint \`calomir_widget_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_file\` add constraint \`calomir_widget_file_package_id_foreign\` foreign key (\`package_id\`) references \`calomir_widget_package\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_scope_rule\` drop foreign key \`calomir_scope_rule_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_linked_account\` drop foreign key \`calomir_linked_account_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_group\` drop foreign key \`calomir_widget_group_widget_id_foreign\`;`);
    this.addSql(`alter table \`calomir_widget_file\` drop foreign key \`calomir_widget_file_package_id_foreign\`;`);

    this.addSql(`drop table if exists \`calomir_secret\`;`);
    this.addSql(`drop table if exists \`calomir_widget\`;`);
    this.addSql(`drop table if exists \`calomir_scope_rule\`;`);
    this.addSql(`drop table if exists \`calomir_linked_account\`;`);
    this.addSql(`drop table if exists \`calomir_widget_group\`;`);
    this.addSql(`drop table if exists \`calomir_widget_package\`;`);
    this.addSql(`drop table if exists \`calomir_widget_file\`;`);
  }

}
