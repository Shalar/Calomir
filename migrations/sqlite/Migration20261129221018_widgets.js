import { Migration } from '@mikro-orm/migrations';

export class Migration20261129221018_widgets extends Migration {

  name = 'Migration20261129221018_widgets';

  async up() {
    this.addSql(`create table \`calomir_secret\` (\`id\` text not null primary key, \`name\` text not null, \`description\` text not null default '', \`value_cipher\` text not null, \`allowed_origins\` json not null, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_secret_name_unique\` on \`calomir_secret\` (\`name\`);`);

    this.addSql(`create table \`calomir_widget\` (\`id\` text not null primary key, \`type\` text not null, \`title\` text not null, \`enabled\` integer not null default true, \`position\` text not null, \`settings\` json not null, \`version\` integer not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create index \`calomir_widget_type_index\` on \`calomir_widget\` (\`type\`);`);

    this.addSql(`create table \`calomir_scope_rule\` (\`id\` text not null primary key, \`widget_id\` text not null, \`group_id\` text not null, \`scope\` text not null, constraint \`calomir_scope_rule_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_scope_rule_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_scope_rule_widget_id_index\` on \`calomir_scope_rule\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_scope_rule_group_id_index\` on \`calomir_scope_rule\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_scope_rule_widget_id_group_id_scope_unique\` on \`calomir_scope_rule\` (\`widget_id\`, \`group_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_linked_account\` (\`id\` text not null primary key, \`user_id\` text not null, \`widget_id\` text not null, \`service_entry\` text not null, \`external_id\` text not null, \`created_at\` datetime not null, constraint \`calomir_linked_account_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade, constraint \`calomir_linked_account_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_linked_account_user_id_index\` on \`calomir_linked_account\` (\`user_id\`);`);
    this.addSql(`create index \`calomir_linked_account_widget_id_index\` on \`calomir_linked_account\` (\`widget_id\`);`);
    this.addSql(`create unique index \`calomir_linked_account_user_id_widget_id_service_entry_unique\` on \`calomir_linked_account\` (\`user_id\`, \`widget_id\`, \`service_entry\`);`);

    this.addSql(`create table \`calomir_widget_group\` (\`id\` text not null primary key, \`widget_id\` text not null, \`group_id\` text not null, \`rule\` text not null, constraint \`calomir_widget_group_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_group_widget_id_index\` on \`calomir_widget_group\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_group_group_id_index\` on \`calomir_widget_group\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_widget_group_widget_id_group_id_unique\` on \`calomir_widget_group\` (\`widget_id\`, \`group_id\`);`);

    this.addSql(`create table \`calomir_widget_package\` (\`id\` text not null primary key, \`version\` text not null, \`manifest\` json not null, \`builtin\` integer not null default false, \`enabled\` integer not null default false, \`approved_version\` text null, \`approved_by\` text null, \`approved_at\` datetime null, \`installed_by\` text null, \`installed_at\` datetime not null, \`source_repo\` text null, \`sha256\` text null);`);

    this.addSql(`create table \`calomir_widget_file\` (\`package_id\` text not null, \`path\` text not null, \`content_type\` text not null, \`content\` blob not null, primary key (\`package_id\`, \`path\`), constraint \`calomir_widget_file_package_id_foreign\` foreign key (\`package_id\`) references \`calomir_widget_package\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_file_package_id_index\` on \`calomir_widget_file\` (\`package_id\`);`);
  }

  async down() {

    this.addSql(`drop table if exists \`calomir_secret\`;`);
    this.addSql(`drop table if exists \`calomir_widget\`;`);
    this.addSql(`drop table if exists \`calomir_scope_rule\`;`);
    this.addSql(`drop table if exists \`calomir_linked_account\`;`);
    this.addSql(`drop table if exists \`calomir_widget_group\`;`);
    this.addSql(`drop table if exists \`calomir_widget_package\`;`);
    this.addSql(`drop table if exists \`calomir_widget_file\`;`);
  }

}
