import { Migration } from '@mikro-orm/migrations';

export class Migration20261127151214_group_password_policy extends Migration {

  name = 'Migration20261127151214_group_password_policy';

  async up() {
    this.addSql(`create table "calomir_group_password_policy" ("group_id" uuid not null, "policy" jsonb not null, "updated_at" timestamptz not null, primary key ("group_id"));`);

    this.addSql(`alter table "calomir_group_password_policy" add constraint "calomir_group_password_policy_group_id_foreign" foreign key ("group_id") references "calomir_group" ("id") on update cascade on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_group_password_policy" cascade;`);
  }

}
