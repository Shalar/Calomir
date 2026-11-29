import { Migration } from '@mikro-orm/migrations';

export class Migration20261129050620_themes_and_preferences extends Migration {

  name = 'Migration20261129050620_themes_and_preferences';

  async up() {
    this.addSql(`create table \`calomir_theme\` (\`name\` text not null primary key, \`display_name\` text not null, \`document\` json not null, \`installed_by\` text null, \`installed_at\` datetime not null);`);

    this.addSql(`create table \`calomir_preference\` (\`owner\` text not null, \`key\` text not null, \`value\` json not null, \`updated_at\` datetime not null, primary key (\`owner\`, \`key\`));`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_theme\`;`);
    this.addSql(`drop table if exists \`calomir_preference\`;`);
  }

}
