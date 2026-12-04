import { Migration } from '@mikro-orm/migrations';

export class Migration20261204122147_secret_types extends Migration {

  name = 'Migration20261204122147_secret_types';

  async up() {
    this.addSql(`alter table \`calomir_secret\` add \`type\` varchar(16) not null default 'key';`);
  }

  async down() {
    this.addSql(`alter table \`calomir_secret\` drop column \`type\`;`);
  }

}
