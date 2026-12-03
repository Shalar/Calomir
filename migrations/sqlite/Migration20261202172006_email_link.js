import { Migration } from '@mikro-orm/migrations';

export class Migration20261202172006_email_link extends Migration {

  name = 'Migration20261202172006_email_link';

  async up() {
    this.addSql(`alter table \`calomir_email_token\` add column \`binding_hash\` text null;`);
    this.addSql(`alter table \`calomir_email_token\` add column \`payload_ciphertext\` text null;`);
    this.addSql(`create index \`calomir_email_token_binding_hash_index\` on \`calomir_email_token\` (\`binding_hash\`);`);
  }

  async down() {
    this.addSql(`drop index \`calomir_email_token_binding_hash_index\`;`);
    this.addSql(`alter table \`calomir_email_token\` drop column \`binding_hash\`;`);
    this.addSql(`alter table \`calomir_email_token\` drop column \`payload_ciphertext\`;`);
  }

}
