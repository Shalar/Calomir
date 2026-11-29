import { Migration } from '@mikro-orm/migrations';

export class Migration20261127205018_oidc_link_by_email extends Migration {

  name = 'Migration20261127205018_oidc_link_by_email';

  async up() {
    this.addSql(`alter table \`calomir_oidc_provider\` add column \`link_by_verified_email\` integer not null default false;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_oidc_provider\` drop column \`link_by_verified_email\`;`);
  }

}
