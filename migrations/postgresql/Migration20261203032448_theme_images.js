import { Migration } from '@mikro-orm/migrations';

export class Migration20261203032448_theme_images extends Migration {

  name = 'Migration20261203032448_theme_images';

  async up() {
    this.addSql(`create table "calomir_theme_image" ("name" varchar(128) not null, "theme" varchar(64) not null, "media_type" varchar(64) not null, "bytes" bytea not null, "size" int not null, "sha256" varchar(64) not null, "updated_at" timestamptz not null, primary key ("name"));`);
    this.addSql(`create index "calomir_theme_image_theme_index" on "calomir_theme_image" ("theme");`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_theme_image" cascade;`);
  }

}
