import { Migration } from '@mikro-orm/migrations';

export class Migration20261202164353_session_preview extends Migration {

  name = 'Migration20261202164353_session_preview';

  async up() {
    this.addSql(`alter table \`calomir_session\` add \`preview_kind\` varchar(8) null, add \`preview_target\` varchar(36) null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_session\` drop column \`preview_kind\`, drop column \`preview_target\`;`);
  }

}
