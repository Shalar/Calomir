import { Migration } from '@mikro-orm/migrations';

export class Migration20261207222553_widget_sign_ins_storage_oauth extends Migration {

  name = 'Migration20261207222553_widget_sign_ins_storage_oauth';

  async up() {
    this.addSql(`create table \`calomir_oauth_client\` (\`id\` text not null primary key, \`widget_id\` text not null, \`service_entry\` text not null, \`client_id\` text not null, \`secret_cipher\` text null, \`created_at\` datetime not null, constraint \`calomir_oauth_client_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_oauth_client_widget_id_index\` on \`calomir_oauth_client\` (\`widget_id\`);`);
    this.addSql(`create unique index \`calomir_oauth_client_widget_id_service_entry_unique\` on \`calomir_oauth_client\` (\`widget_id\`, \`service_entry\`);`);

    this.addSql(`create table \`calomir_widget_shared_storage\` (\`id\` text not null primary key, \`widget_id\` text not null, \`key\` text not null, \`value\` json not null, \`size\` integer not null, \`updated_at\` datetime not null, \`updated_by_id\` text null, constraint \`calomir_widget_shared_storage_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_shared_storage_updated_by_id_foreign\` foreign key (\`updated_by_id\`) references \`calomir_user\` (\`id\`) on delete set null);`);
    this.addSql(`create index \`calomir_widget_shared_storage_widget_id_index\` on \`calomir_widget_shared_storage\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_shared_storage_updated_by_id_index\` on \`calomir_widget_shared_storage\` (\`updated_by_id\`);`);
    this.addSql(`create unique index \`calomir_widget_shared_storage_widget_id_key_unique\` on \`calomir_widget_shared_storage\` (\`widget_id\`, \`key\`);`);

    this.addSql(`create table \`calomir_widget_sign_in\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`service_entry\` text not null, \`secret_type\` text not null, \`secret_cipher\` text not null, \`account_id\` text null, \`created_at\` datetime not null, \`last_used_at\` datetime null, constraint \`calomir_widget_sign_in_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_sign_in_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_sign_in_widget_id_index\` on \`calomir_widget_sign_in\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_sign_in_user_id_index\` on \`calomir_widget_sign_in\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_widget_sign_in_widget_id_user_id_service_entry_unique\` on \`calomir_widget_sign_in\` (\`widget_id\`, \`user_id\`, \`service_entry\`);`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_oauth_client\`;`);
    this.addSql(`drop table if exists \`calomir_widget_shared_storage\`;`);
    this.addSql(`drop table if exists \`calomir_widget_sign_in\`;`);
  }

}
