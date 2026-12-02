import { Migration } from '@mikro-orm/migrations';

export class Migration20261202122153_jobs extends Migration {

  name = 'Migration20261202122153_jobs';

  async up() {
    this.addSql(`create table \`calomir_job\` (\`key\` text not null primary key, \`enabled\` integer not null default true, \`interval_hours\` integer not null, \`next_run_at\` datetime not null, \`lease_until\` datetime null, \`lease_owner\` text null, \`last_started_at\` datetime null, \`last_finished_at\` datetime null, \`last_status\` text null, \`last_error\` text null, \`last_result\` json null, \`updated_at\` datetime not null);`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_job\`;`);
  }

}
