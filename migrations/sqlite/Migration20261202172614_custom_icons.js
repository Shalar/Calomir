import { Migration } from '@mikro-orm/migrations';

export class Migration20261202172614_custom_icons extends Migration {

  name = 'Migration20261202172614_custom_icons';

  async up() {
    this.addSql(`create table \`calomir_icon\` (\`id\` text not null primary key, \`name\` text not null, \`media_type\` text not null, \`bytes\` blob not null, \`size\` integer not null, \`sha256\` text not null, \`uploaded_by\` text null, \`uploaded_at\` datetime not null, \`updated_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_icon_name_unique\` on \`calomir_icon\` (\`name\`);`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_icon\`;`);
  }

}
