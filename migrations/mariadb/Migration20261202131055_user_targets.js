import { Migration } from '@mikro-orm/migrations';

export class Migration20261202131055_user_targets extends Migration {

  name = 'Migration20261202131055_user_targets';

  async up() {
    this.addSql(`create table \`calomir_menu_item_user\` (\`id\` varchar(36) not null, \`item_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`rule\` varchar(8) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_menu_item_user\` add index \`calomir_menu_item_user_item_id_index\` (\`item_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_user\` add index \`calomir_menu_item_user_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_user\` add unique \`calomir_menu_item_user_item_id_user_id_unique\` (\`item_id\`, \`user_id\`);`);

    this.addSql(`create table \`calomir_scope_rule_user\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`scope\` varchar(160) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add index \`calomir_scope_rule_user_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add index \`calomir_scope_rule_user_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add unique \`calomir_scope_rule_user_widget_id_user_id_scope_unique\` (\`widget_id\`, \`user_id\`, \`scope\`);`);

    this.addSql(`create table \`calomir_widget_user\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`rule\` varchar(8) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_user\` add index \`calomir_widget_user_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_user\` add index \`calomir_widget_user_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_widget_user\` add unique \`calomir_widget_user_widget_id_user_id_unique\` (\`widget_id\`, \`user_id\`);`);

    this.addSql(`alter table \`calomir_menu_item_user\` add constraint \`calomir_menu_item_user_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_menu_item_user\` add constraint \`calomir_menu_item_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_scope_rule_user\` add constraint \`calomir_scope_rule_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_scope_rule_user\` add constraint \`calomir_scope_rule_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_widget_user\` add constraint \`calomir_widget_user_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_user\` add constraint \`calomir_widget_user_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_menu_item_user\`;`);
    this.addSql(`drop table if exists \`calomir_scope_rule_user\`;`);
    this.addSql(`drop table if exists \`calomir_widget_user\`;`);
  }

}
