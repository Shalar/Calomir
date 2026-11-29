import { Migration } from '@mikro-orm/migrations';

export class Migration20261129050620_themes_and_preferences extends Migration {

  name = 'Migration20261129050620_themes_and_preferences';

  async up() {
    this.addSql(`create table "calomir_theme" ("name" varchar(64) not null, "display_name" varchar(128) not null, "document" jsonb not null, "installed_by" uuid null, "installed_at" timestamptz not null, primary key ("name"));`);

    this.addSql(`create table "calomir_preference" ("owner" varchar(64) not null, "key" varchar(64) not null, "value" jsonb not null, "updated_at" timestamptz not null, primary key ("owner", "key"));`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_theme" cascade;`);
    this.addSql(`drop table if exists "calomir_preference" cascade;`);
  }

}
