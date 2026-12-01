import { Migration } from '@mikro-orm/migrations';

export class Migration20261201042608_sign_in_order extends Migration {

  name = 'Migration20261201042608_sign_in_order';

  async up() {
    this.addSql(`alter table \`calomir_oidc_provider\` add column \`position\` text null;`);

    this.addSql(`alter table \`calomir_oidc_login_state\` add column \`silent\` integer not null default false;`);

    this.addSql(`alter table \`calomir_session\` add column \`id_token_ciphertext\` text null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_oidc_login_state\` drop column \`silent\`;`);

    this.addSql(`alter table \`calomir_oidc_provider\` drop column \`position\`;`);

    this.addSql(`alter table \`calomir_session\` drop column \`id_token_ciphertext\`;`);
  }

}
