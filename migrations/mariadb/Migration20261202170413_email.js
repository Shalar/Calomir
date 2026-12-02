import { Migration } from '@mikro-orm/migrations';

export class Migration20261202170413_email extends Migration {

  name = 'Migration20261202170413_email';

  async up() {
    this.addSql(`create table \`calomir_email_token\` (\`id\` varchar(36) not null, \`token_hash\` varchar(64) not null, \`user_id\` varchar(36) not null, \`purpose\` varchar(16) not null, \`email\` varchar(320) not null, \`expires_at\` datetime not null, \`used_at\` datetime null, \`created_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_email_token\` add unique \`calomir_email_token_token_hash_unique\` (\`token_hash\`);`);
    this.addSql(`alter table \`calomir_email_token\` add index \`calomir_email_token_user_id_index\` (\`user_id\`);`);

    this.addSql(`alter table \`calomir_user\` add \`email_verified_at\` datetime null;`);

    this.addSql(`alter table \`calomir_email_token\` add constraint \`calomir_email_token_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_email_token\`;`);

    this.addSql(`alter table \`calomir_user\` drop column \`email_verified_at\`;`);
  }

}
