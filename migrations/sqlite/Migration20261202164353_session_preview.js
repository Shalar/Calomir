import { Migration } from '@mikro-orm/migrations';

export class Migration20261202164353_session_preview extends Migration {

  name = 'Migration20261202164353_session_preview';

  async up() {
    this.addSql(`alter table \`calomir_session\` add column \`preview_kind\` text null;`);
    this.addSql(`alter table \`calomir_session\` add column \`preview_target\` text null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_session\` drop column \`preview_kind\`;`);
    this.addSql(`alter table \`calomir_session\` drop column \`preview_target\`;`);
  }

}
