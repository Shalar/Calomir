import { Migration } from '@mikro-orm/migrations';

export class Migration20261207222553_widget_sign_ins_storage_oauth extends Migration {

  name = 'Migration20261207222553_widget_sign_ins_storage_oauth';

  async up() {
    this.addSql(`create table "calomir_oauth_client" ("id" uuid not null, "widget_id" uuid not null, "service_entry" uuid not null, "client_id" varchar(500) not null, "secret_cipher" text null, "created_at" timestamptz not null, primary key ("id"));`);
    this.addSql(`alter table "calomir_oauth_client" add constraint "calomir_oauth_client_widget_id_service_entry_unique" unique ("widget_id", "service_entry");`);

    this.addSql(`create table "calomir_widget_shared_storage" ("id" uuid not null, "widget_id" uuid not null, "key" varchar(64) not null, "value" jsonb not null, "size" int not null, "updated_at" timestamptz not null, "updated_by_id" uuid null, primary key ("id"));`);
    this.addSql(`alter table "calomir_widget_shared_storage" add constraint "calomir_widget_shared_storage_widget_id_key_unique" unique ("widget_id", "key");`);

    this.addSql(`create table "calomir_widget_sign_in" ("id" uuid not null, "widget_id" uuid not null, "user_id" uuid not null, "service_entry" uuid not null, "secret_type" varchar(16) not null, "secret_cipher" text not null, "account_id" varchar(255) null, "created_at" timestamptz not null, "last_used_at" timestamptz null, primary key ("id"));`);
    this.addSql(`create index "calomir_widget_sign_in_user_id_index" on "calomir_widget_sign_in" ("user_id");`);
    this.addSql(`alter table "calomir_widget_sign_in" add constraint "calomir_widget_sign_in_widget_id_user_id_service_entry_unique" unique ("widget_id", "user_id", "service_entry");`);

    this.addSql(`alter table "calomir_oauth_client" add constraint "calomir_oauth_client_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);

    this.addSql(`alter table "calomir_widget_shared_storage" add constraint "calomir_widget_shared_storage_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_shared_storage" add constraint "calomir_widget_shared_storage_updated_by_id_foreign" foreign key ("updated_by_id") references "calomir_user" ("id") on delete set null;`);

    this.addSql(`alter table "calomir_widget_sign_in" add constraint "calomir_widget_sign_in_widget_id_foreign" foreign key ("widget_id") references "calomir_widget" ("id") on delete cascade;`);
    this.addSql(`alter table "calomir_widget_sign_in" add constraint "calomir_widget_sign_in_user_id_foreign" foreign key ("user_id") references "calomir_user" ("id") on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_oauth_client" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_shared_storage" cascade;`);
    this.addSql(`drop table if exists "calomir_widget_sign_in" cascade;`);
  }

}
