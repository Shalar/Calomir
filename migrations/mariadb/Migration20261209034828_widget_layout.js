import { Migration } from '@mikro-orm/migrations';

export class Migration20261209034828_widget_layout extends Migration {

  name = 'Migration20261209034828_widget_layout';

  async up() {
    this.addSql(`alter table \`calomir_widget\` add \`width\` varchar(16) null, add \`max_height\` int null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_widget\` drop column \`width\`, drop column \`max_height\`;`);
  }

}
