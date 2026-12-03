import { Migration } from '@mikro-orm/migrations';

export class Migration20261203050134_repositories extends Migration {

  name = 'Migration20261203050134_repositories';

  async up() {
    this.addSql(`create table \`calomir_repository\` (\`id\` text not null primary key, \`url\` text not null, \`public_key\` text not null, \`name\` text not null, \`signed_index\` json not null, \`generated_at\` datetime not null, \`checked_at\` datetime not null, \`last_error\` text null, \`added_by\` text null, \`added_at\` datetime not null);`);
    this.addSql(`create unique index \`calomir_repository_url_unique\` on \`calomir_repository\` (\`url\`);`);

    this.addSql(`alter table \`calomir_theme\` add column \`source_repo\` text null;`);
    this.addSql(`alter table \`calomir_theme\` add column \`source_version\` text null;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_repository\`;`);

    this.addSql(`alter table \`calomir_theme\` drop column \`source_repo\`;`);
    this.addSql(`alter table \`calomir_theme\` drop column \`source_version\`;`);
  }

}
