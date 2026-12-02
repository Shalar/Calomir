import { Migration } from '@mikro-orm/migrations';

export class Migration20261202131055_user_targets extends Migration {

  name = 'Migration20261202131055_user_targets';

  async up() {
    this.addSql(`create table "calomir_menu_item_user" ("id" uuid not null, "item_id" uuid not null, "user_id" uuid not null, "rule" varchar(8) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_menu_item_user_user_id_index" on "calomir_menu_item_user" ("user_id");`);
    this.addSql(`alter table "calomir_menu_item_user" add constraint "calomir_menu_item_user_item_id_user_id_unique" unique ("item_id", "user_id");`);

    this.addSql(`create table "calomir_scope_rule_user" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "scope" varchar(160) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_scope_rule_user_widget_id_index" on "calomir_scope_rule_user" ("widget_id");`);
    this.addSql(`create index "calomir_scope_rule_user_user_id_index" on "calomir_scope_rule_user" ("user_id");`);
    this.addSql(`alter table "calomir_scope_rule_user" add constraint "calomir_scope_rule_user_widget_id_user_id_scope_unique" unique ("widget_id", "user_id", "scope");`);

    this.addSql(`create table "calomir_widget_user" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "rule" varchar(8) not null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_user_user_id_index" on "calomir_widget_user" ("user_id");`);
    this.addSql(`alter table "calomir_widget_user" add constraint "calomir_widget_user_widget_id_user_id_unique" unique ("widget_id", "user_id");`);

    this.addSql(`alter table "calomir_menu_item_user" add constraint "calomir_menu_item_user_item_id_foreign" foreign key ("item_id") references "calomir_menu_item" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_menu_item_user" add constraint "calomir_menu_item_user_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_scope_rule_user" add constraint "calomir_scope_rule_user_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_scope_rule_user" add constraint "calomir_scope_rule_user_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_user" add constraint "calomir_widget_user_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_user" add constraint "calomir_widget_user_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_menu_item_user" cascade;`);
    this.addSql(`drop table if exists "calomir_scope_rule_user" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_user" cascade;`);
  }

}
