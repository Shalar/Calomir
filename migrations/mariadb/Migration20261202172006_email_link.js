import { Migration } from '@mikro-orm/migrations';

export class Migration20261202172006_email_link extends Migration {

  name = 'Migration20261202172006_email_link';

  async up() {
    this.addSql(`alter table \`calomir_email_token\` add \`binding_hash\` varchar(64) null, add \`payload_ciphertext\` text null;`);
    this.addSql(`alter table \`calomir_email_token\` add index \`calomir_email_token_binding_hash_index\` (\`binding_hash\`);`);
  }

  async down() {
    this.addSql(`alter table \`calomir_email_token\` drop index \`calomir_email_token_binding_hash_index\`;`);
    this.addSql(`alter table \`calomir_email_token\` drop column \`binding_hash\`, drop column \`payload_ciphertext\`;`);
  }

}
