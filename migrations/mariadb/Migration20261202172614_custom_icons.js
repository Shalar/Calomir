import { Migration } from '@mikro-orm/migrations';

export class Migration20261202172614_custom_icons extends Migration {

  name = 'Migration20261202172614_custom_icons';

  async up() {
    this.addSql(`create table \`calomir_icon\` (\`id\` varchar(36) not null, \`name\` varchar(64) not null, \`media_type\` varchar(64) not null, \`bytes\` longblob not null, \`size\` int not null, \`sha256\` varchar(64) not null, \`uploaded_by\` varchar(128) null, \`uploaded_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_icon\` add unique \`calomir_icon_name_unique\` (\`name\`);`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_icon\`;`);
  }

}
