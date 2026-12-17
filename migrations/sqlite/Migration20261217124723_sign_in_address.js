import { Migration } from '@mikro-orm/migrations';

export class Migration20261217124723_sign_in_address extends Migration {

  name = 'Migration20261217124723_sign_in_address';

  async up() {
    this.addSql(`alter table \`calomir_widget_sign_in\` add column \`address\` text null;`);
    this.addSql(`alter table \`calomir_widget_sign_in\` add column \`moved\` integer not null default false;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_widget_sign_in\` drop column \`address\`;`);
    this.addSql(`alter table \`calomir_widget_sign_in\` drop column \`moved\`;`);
  }

}
