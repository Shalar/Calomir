import { Migration } from '@mikro-orm/migrations';

export class Migration20261203050134_repositories extends Migration {

  name = 'Migration20261203050134_repositories';

  async up() {
    this.addSql(`create table "calomir_repository" ("id" uuid not null, "url" varchar(500) not null, "public_key" varchar(100) not null, "name" varchar(128) not null, "signed_index" jsonb not null, "generated_at" timestamptz not null, "checked_at" timestamptz not null, "last_error" varchar(32) null, "added_by" uuid null, "added_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_repository" add constraint "calomir_repository_url_unique" unique ("url");`);

    this.addSql(`alter table "calomir_theme" add "source_repo" uuid null, add "source_version" varchar(32) null;`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_repository" cascade;`);

    this.addSql(`alter table "calomir_theme" drop column "source_repo", drop column "source_version";`);
  }

}
