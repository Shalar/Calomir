import { Migration } from '@mikro-orm/migrations';

export class Migration20261202131055_user_targets extends Migration {

  name = 'Migration20261202131055_user_targets';

  async up() {
    this.addSql(`create table \`calomir_menu_item_user\` (\`id\` text not null primary key, \`item_id\` text not null, \`user_id\` text not null, \`rule\` text not null, constraint \`calomir_menu_item_user_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade, constraint \`calomir_menu_item_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_menu_item_user_item_id_index\` on \`calomir_menu_item_user\` (\`item_id\`);`);
    this.addSql(`create index \`calomir_menu_item_user_user_id_index\` on \`calomir_menu_item_user\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_menu_item_user_item_id_user_id_unique\` on \`calomir_menu_item_user\` (\`item_id\`, \`user_id\`);`);

    this.addSql(`create table \`calomir_scope_rule_user\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`scope\` text not null, constraint \`calomir_scope_rule_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_scope_rule_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_scope_rule_user_widget_id_index\` on \`calomir_scope_rule_user\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_scope_rule_user_user_id_index\` on \`calomir_scope_rule_user\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_scope_rule_user_widget_id_user_id_scope_unique\` on \`calomir_scope_rule_user\` (\`widget_id\`, \`user_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_widget_user\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`rule\` text not null, constraint \`calomir_widget_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_user_widget_id_index\` on \`calomir_widget_user\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_user_user_id_index\` on \`calomir_widget_user\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_widget_user_widget_id_user_id_unique\` on \`calomir_widget_user\` (\`widget_id\`, \`user_id\`);`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_menu_item_user\`;`);
    this.addSql(`drop table if exists \`calomir_scope_rule_user\`;`);
    this.addSql(`drop table if exists \`calomir_widget_user\`;`);
  }

}
