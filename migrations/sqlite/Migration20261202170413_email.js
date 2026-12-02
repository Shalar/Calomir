import { Migration } from '@mikro-orm/migrations';

export class Migration20261202170413_email extends Migration {

  name = 'Migration20261202170413_email';

  async up() {
    this.addSql(`create table \`calomir_email_token\` (\`id\` text not null primary key, \`token_hash\` text not null, \`user_id\` text not null, \`purpose\` text not null, \`email\` text not null, \`expires_at\` datetime not null, \`used_at\` datetime null, \`created_at\` datetime not null, constraint \`calomir_email_token_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade);`);
    this.addSql(`create unique index \`calomir_email_token_token_hash_unique\` on \`calomir_email_token\` (\`token_hash\`);`);
    this.addSql(`create index \`calomir_email_token_user_id_index\` on \`calomir_email_token\` (\`user_id\`);`);

    this.addSql(`alter table \`calomir_user\` add column \`email_verified_at\` datetime null;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_email_token\`;`);

    this.addSql(`alter table \`calomir_user\` drop column \`email_verified_at\`;`);
  }

}
