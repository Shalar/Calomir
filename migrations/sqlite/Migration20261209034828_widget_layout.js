import { Migration } from '@mikro-orm/migrations';

export class Migration20261209034828_widget_layout extends Migration {

  name = 'Migration20261209034828_widget_layout';

  async up() {
    this.addSql(`alter table \`calomir_widget\` add column \`width\` text null;`);
    this.addSql(`alter table \`calomir_widget\` add column \`max_height\` integer null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_widget\` drop column \`width\`;`);
    this.addSql(`alter table \`calomir_widget\` drop column \`max_height\`;`);
  }

}
