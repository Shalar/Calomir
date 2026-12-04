import { Migration } from '@mikro-orm/migrations';

export class Migration20261204191209_widget_storage extends Migration {

  name = 'Migration20261204191209_widget_storage';

  async up() {
    this.addSql(`create table "calomir_widget_storage" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "key" varchar(64) not null, "value" jsonb not null, "size" int not null, "updated_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_storage_user_id_index" on "calomir_widget_storage" ("user_id");`);
    this.addSql(`alter table "calomir_widget_storage" add constraint "calomir_widget_storage_widget_id_user_id_key_unique" unique ("widget_id", "user_id", "key");`);

    this.addSql(`alter table "calomir_widget" add "storage_per_user" int null, add "storage_total" int null;`);

    this.addSql(`alter table "calomir_widget_storage" add constraint "calomir_widget_storage_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_storage" add constraint "calomir_widget_storage_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_widget_storage" cascade;`);

    this.addSql(`alter table "calomir_widget" drop column "storage_per_user", drop column "storage_total";`);
  }

}
