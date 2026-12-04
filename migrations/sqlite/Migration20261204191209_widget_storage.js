import { Migration } from '@mikro-orm/migrations';

export class Migration20261204191209_widget_storage extends Migration {

  name = 'Migration20261204191209_widget_storage';

  async up() {
    this.addSql(`create table \`calomir_widget_storage\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`key\` text not null, \`value\` json not null, \`size\` integer not null, \`updated_at\` datetime not null, constraint \`calomir_widget_storage_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_storage_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_storage_widget_id_index\` on \`calomir_widget_storage\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_storage_user_id_index\` on \`calomir_widget_storage\` (\`user_id\`);`);
    this.addSql(`create unique index \`calomir_widget_storage_widget_id_user_id_key_unique\` on \`calomir_widget_storage\` (\`widget_id\`, \`user_id\`, \`key\`);`);

    this.addSql(`alter table \`calomir_widget\` add column \`storage_per_user\` integer null;`);
    this.addSql(`alter table \`calomir_widget\` add column \`storage_total\` integer null;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_widget_storage\`;`);

    this.addSql(`alter table \`calomir_widget\` drop column \`storage_per_user\`;`);
    this.addSql(`alter table \`calomir_widget\` drop column \`storage_total\`;`);
  }

}
