import { Migration } from '@mikro-orm/migrations';

export class Migration20261207035205_secret_pairs extends Migration {

  name = 'Migration20261207035205_secret_pairs';

  async up() {
    this.addSql(`alter table \`calomir_secret\` add \`service\` varchar(40) null, add \`choices\` json null;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_secret\` drop column \`service\`, drop column \`choices\`;`);
  }

}
