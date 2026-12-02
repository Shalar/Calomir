import { Migration } from '@mikro-orm/migrations';

export class Migration20261202122153_jobs extends Migration {

  name = 'Migration20261202122153_jobs';

  async up() {
    this.addSql(`create table "calomir_job" ("key" varchar(64) not null, "enabled" boolean not null default true, "interval_hours" int not null, "next_run_at" timestamptz not null, "lease_until" timestamptz null, "lease_owner" varchar(64) null, "last_started_at" timestamptz null, "last_finished_at" timestamptz null, "last_status" varchar(16) null, "last_error" varchar(500) null, "last_result" jsonb null, "updated_at" timestamptz not null, primary key ("key"));`);
  }

  async down() {
    this.addSql(`drop table if exists "calomir_job" cascade;`);
  }

}
