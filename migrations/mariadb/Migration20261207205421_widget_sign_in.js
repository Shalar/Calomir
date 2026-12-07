import { Migration } from '@mikro-orm/migrations';

export class Migration20261207205421_widget_sign_in extends Migration {

  name = 'Migration20261207205421_widget_sign_in';

  async up() {
    this.addSql(`create table \`calomir_widget_sign_in\` (\`id\` varchar(36) not null, \`widget_id\` varchar(36) not null, \`user_id\` varchar(36) not null, \`service_entry\` varchar(36) not null, \`secret_type\` varchar(16) not null, \`secret_cipher\` text not null, \`account_id\` varchar(255) null, \`created_at\` datetime not null, \`last_used_at\` datetime null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_widget_sign_in\` add index \`calomir_widget_sign_in_widget_id_index\` (\`widget_id\`);`);
    this.addSql(`alter table \`calomir_widget_sign_in\` add index \`calomir_widget_sign_in_user_id_index\` (\`user_id\`);`);
    this.addSql(`alter table \`calomir_widget_sign_in\` add unique \`calomir_widget_sign_in_widget_id_user_id_service_entry_unique\` (\`widget_id\`, \`user_id\`, \`service_entry\`);`);

    this.addSql(`alter table \`calomir_widget_sign_in\` add constraint \`calomir_widget_sign_in_widget_id_foreign\` foreign key (\`widget_id\`) references \`calomir_widget\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_widget_sign_in\` add constraint \`calomir_widget_sign_in_user_id_foreign\` foreign key (\`user_id\`) references \`calomir_user\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_widget_sign_in\`;`);
  }

}
