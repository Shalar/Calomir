import { Migration } from '@mikro-orm/migrations';

export class Migration20261127154358_required_actions extends Migration {

  name = 'Migration20261127154358_required_actions';

  async up() {
    this.addSql(`alter table \`calomir_user\` add column \`password_change_required\` integer not null default false;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_user\` drop column \`password_change_required\`;`);
  }

}
