import { Migration } from '@mikro-orm/migrations';

export class Migration20261207035205_secret_pairs extends Migration {

  name = 'Migration20261207035205_secret_pairs';

  async up() {
    this.addSql(`alter table \`calomir_secret\` add column \`service\` text null;`);
    this.addSql(`alter table \`calomir_secret\` add column \`choices\` json null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_secret\` drop column \`service\`;`);
    this.addSql(`alter table \`calomir_secret\` drop column \`choices\`;`);
  }

}
