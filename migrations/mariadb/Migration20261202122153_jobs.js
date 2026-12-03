import { Migration } from '@mikro-orm/migrations';

export class Migration20261202122153_jobs extends Migration {

  name = 'Migration20261202122153_jobs';

  async up() {
    this.addSql(`create table \`calomir_job\` (\`key\` varchar(64) not null, \`enabled\` tinyint(1) not null default true, \`interval_hours\` int not null, \`next_run_at\` datetime not null, \`lease_until\` datetime null, \`lease_owner\` varchar(64) null, \`last_started_at\` datetime null, \`last_finished_at\` datetime null, \`last_status\` varchar(16) null, \`last_error\` varchar(500) null, \`last_result\` json null, \`updated_at\` datetime not null, primary key (\`key\`)) default character set utf8mb4 engine = InnoDB;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_job\`;`);
  }

}
