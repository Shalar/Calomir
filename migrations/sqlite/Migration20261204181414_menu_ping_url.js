import { Migration } from '@mikro-orm/migrations';

export class Migration20261204181414_menu_ping_url extends Migration {

  name = 'Migration20261204181414_menu_ping_url';

  async up() {
    this.addSql(`alter table \`calomir_menu_item\` add column \`ping_url\` text null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_menu_item\` drop column \`ping_url\`;`);
  }

}
