import { Migration } from '@mikro-orm/migrations';

export class Migration20261217124723_sign_in_address extends Migration {

  name = 'Migration20261217124723_sign_in_address';

  async up() {
    this.addSql(`alter table \`calomir_widget_sign_in\` add \`address\` varchar(2048) null, add \`moved\` tinyint(1) not null default false;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_widget_sign_in\` drop column \`address\`, drop column \`moved\`;`);
  }

}
