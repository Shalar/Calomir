import { Migration } from '@mikro-orm/migrations';

export class Migration20261204191209_widget_storage extends Migration {

  name = 'Migration20261204191209_widget_storage';

  async up() {
    this.addSql(`create table \`calomir_widget_storage\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`key\` varchar(64) not null, \`value\` json not null, \`size\` int not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_storage\` add index \`calomir_widget_storage_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_storage\` add index \`calomir_widget_storage_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_widget_storage\` add unique \`calomir_widget_storage_widget_id_user_id_key_unique\` (\`widget_id\`, \`user_id\`, \`key\`);`);

    this.addSql(`alter table \`calomir_widget\` add \`storage_per_user\` int null, add \`storage_total\` int null;`);

    this.addSql(`alter table \`calomir_widget_storage\` add constraint \`calomir_widget_storage_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_storage\` add constraint \`calomir_widget_storage_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_widget_storage\`;`);

    this.addSql(`alter table \`calomir_widget\` drop column \`storage_per_user\`, drop column \`storage_total\`;`);
  }

}
