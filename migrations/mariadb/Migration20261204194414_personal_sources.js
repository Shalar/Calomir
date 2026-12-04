import { Migration } from '@mikro-orm/migrations';

export class Migration20261204194414_personal_sources extends Migration {

  name = 'Migration20261204194414_personal_sources';

  async up() {
    this.addSql(`create table \`calomir_widget_personal_source\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`name\` varchar(64) not null, \`kind\` varchar(40) not null, \`url\` text not null, \`secret_type\` varchar(16) null, \`secret_cipher\` text null, \`created_at\` datetime not null, \`last_used_at\` datetime null, \`removed_at\` datetime null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_personal_source\` add index \`calomir_widget_personal_source_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_personal_source\` add index \`calomir_widget_personal_source_user_id_index\` (\`user_id\`);`);

    this.addSql(`alter table \`calomir_widget\` add \`personal_max\` int null, add \`personal_origins\` json null;`);

    this.addSql(`alter table \`calomir_widget_group\` add \`sources\` tinyint(1) not null default false;`);

    this.addSql(`alter table \`calomir_widget_user\` add \`sources\` tinyint(1) not null default false;`);

    this.addSql(`alter table \`calomir_widget_personal_source\` add constraint \`calomir_widget_personal_source_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_personal_source\` add constraint \`calomir_widget_personal_source_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_widget_personal_source\`;`);

    this.addSql(`alter table \`calomir_widget\` drop column \`personal_max\`, drop column \`personal_origins\`;`);

    this.addSql(`alter table \`calomir_widget_group\` drop column \`sources\`;`);

    this.addSql(`alter table \`calomir_widget_user\` drop column \`sources\`;`);
  }

}
