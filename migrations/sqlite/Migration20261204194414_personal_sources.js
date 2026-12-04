import { Migration } from '@mikro-orm/migrations';

export class Migration20261204194414_personal_sources extends Migration {

  name = 'Migration20261204194414_personal_sources';

  async up() {
    this.addSql(`create table \`calomir_widget_personal_source\` (\`id\` text not null primary key, \`widget_id\` text not null, \`user_id\` text not null, \`name\` text not null, \`kind\` text not null, \`url\` text not null, \`secret_type\` text null, \`secret_cipher\` text null, \`created_at\` datetime not null, \`last_used_at\` datetime null, \`removed_at\` datetime null, constraint \`calomir_widget_personal_source_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade, constraint \`calomir_widget_personal_source_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_widget_personal_source_widget_id_index\` on \`calomir_widget_personal_source\` (\`widget_id\`);`);
    this.addSql(`create index \`calomir_widget_personal_source_user_id_index\` on \`calomir_widget_personal_source\` (\`user_id\`);`);

    this.addSql(`alter table \`calomir_widget\` add column \`personal_max\` integer null;`);
    this.addSql(`alter table \`calomir_widget\` add column \`personal_origins\` json null;`);

    this.addSql(`alter table \`calomir_widget_group\` add column \`sources\` integer not null default false;`);

    this.addSql(`alter table \`calomir_widget_user\` add column \`sources\` integer not null default false;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_widget_personal_source\`;`);

    this.addSql(`alter table \`calomir_widget\` drop column \`personal_max\`;`);
    this.addSql(`alter table \`calomir_widget\` drop column \`personal_origins\`;`);

    this.addSql(`alter table \`calomir_widget_group\` drop column \`sources\`;`);

    this.addSql(`alter table \`calomir_widget_user\` drop column \`sources\`;`);
  }

}
