import { Migration } from '@mikro-orm/migrations';

export class Migration20261202170413_email extends Migration {

  name = 'Migration20261202170413_email';

  async up() {
    this.addSql(`create table "calomir_email_token" ("id" uuid not null, "token_hash" varchar(64) not null, "user_id" uuid not null, "purpose" varchar(16) not null, "email" varchar(320) not null, "expires_at" timestamptz not null, "used_at" timestamptz null, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_email_token" add constraint "calomir_email_token_token_hash_unique" unique ("token_hash");`);
    this.addSql(`create index "calomir_email_token_user_id_index" on "calomir_email_token" ("user_id");`);

    this.addSql(`alter table "calomir_user" add "email_verified_at" timestamptz null;`);

    this.addSql(`alter table "calomir_email_token" add constraint "calomir_email_token_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_email_token" cascade;`);

    this.addSql(`alter table "calomir_user" drop column "email_verified_at";`);
  }

}
