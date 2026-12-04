import { Migration } from '@mikro-orm/migrations';

/**
 * Calomir no longer ships widgets (the calendar comes from the Rawn repository), so widget packages lose their
 * builtin flag. A former built-in package keeps its row, settings and widgets but has no files: installing it from a
 * repository or an upload fills them in.
 */
export class Migration20261204045434_remove_builtin_widgets extends Migration {

  name = 'Migration20261204045434_remove_builtin_widgets';

  async up() {
    this.addSql(`alter table \`calomir_widget_package\` drop column \`builtin\`;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_widget_package\` add column \`builtin\` integer not null default false;`);
  }

}
