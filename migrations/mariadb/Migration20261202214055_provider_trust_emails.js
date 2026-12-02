import { Migration } from '@mikro-orm/migrations';

export class Migration20261202214055_provider_trust_emails extends Migration {

  name = 'Migration20261202214055_provider_trust_emails';

  async up() {
    this.addSql(`alter table \`calomir_oidc_provider\` add \`trust_emails\` tinyint(1) not null default false;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_oidc_provider\` drop column \`trust_emails\`;`);
  }

}
