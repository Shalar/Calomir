import { Migration } from '@mikro-orm/migrations';

export class Migration20261203050134_repositories extends Migration {

  name = 'Migration20261203050134_repositories';

  async up() {
    this.addSql(`create table \`calomir_repository\` (\`id\` varchar(36) not null, \`url\` varchar(500) not null, \`public_key\` varchar(100) not null, \`name\` varchar(128) not null, \`signed_index\` json not null, \`generated_at\` datetime not null, \`checked_at\` datetime not null, \`last_error\` varchar(32) null, \`added_by\` varchar(36) null, \`added_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_repository\` add unique \`calomir_repository_url_unique\` (\`url\`);`);

    this.addSql(`alter table \`calomir_theme\` add \`source_repo\` varchar(36) null, add \`source_version\` varchar(32) null;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_repository\`;`);

    this.addSql(`alter table \`calomir_theme\` drop column \`source_repo\`, drop column \`source_version\`;`);
  }

}
