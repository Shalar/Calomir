import { Migration } from '@mikro-orm/migrations';

export class Migration20261127154358_required_actions extends Migration {

  name = 'Migration20261127154358_required_actions';

  async up() {
    this.addSql(`alter table \`calomir_user\` add \`password_change_required\` tinyint(1) not null default false;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_user\` drop column \`password_change_required\`;`);
  }

}
