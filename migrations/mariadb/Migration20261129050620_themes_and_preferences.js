import { Migration } from '@mikro-orm/migrations';

export class Migration20261129050620_themes_and_preferences extends Migration {

  name = 'Migration20261129050620_themes_and_preferences';

  async up() {
    this.addSql(`create table \`calomir_theme\` (\`name\` varchar(64) not null, \`display_name\` varchar(128) not null, \`document\` json not null, \`installed_by\` varchar(36) null, \`installed_at\` datetime not null, primary key (\`name\`)) default character set utf8mb4 engine = InnoDB;`);

    this.addSql(`create table \`calomir_preference\` (\`owner\` varchar(64) not null, \`key\` varchar(64) not null, \`value\` json not null, \`updated_at\` datetime not null, primary key (\`owner\`, \`key\`)) default character set utf8mb4 engine = InnoDB;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_theme\`;`);
    this.addSql(`drop table if exists \`calomir_preference\`;`);
  }

}
