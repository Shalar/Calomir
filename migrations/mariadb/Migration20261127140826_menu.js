import { Migration } from '@mikro-orm/migrations';

export class Migration20261127140826_menu extends Migration {

  name = 'Migration20261127140826_menu';

  async up() {
    this.addSql(`create table \`calomir_menu_item\` (\`id\` varchar(36) not null, \`kind\` varchar(16) not null, \`parent_id\` varchar(36) null, \`position\` varchar(255) not null, \`label\` varchar(128) not null, \`url\` text null, \`open_mode\` varchar(16) not null default 'frame', \`icon\` varchar(255) null, \`enabled\` tinyint(1) not null default true, \`frame_status\` varchar(16) null, \`version\` int not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_menu_item\` add index \`calomir_menu_item_parent_id_index\` (\`parent_id\`);`);

    this.addSql(`create table \`calomir_menu_item_group\` (\`id\` varchar(36) not null, \`item_id\` varchar(36) not null, \`group_id\` varchar(36) not null, \`rule\` varchar(8) not null, primary key (\`id\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_menu_item_group\` add index \`calomir_menu_item_group_item_id_index\` (\`item_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_group\` add index \`calomir_menu_item_group_group_id_index\` (\`group_id\`);`);
    this.addSql(`alter table \`calomir_menu_item_group\` add unique \`calomir_menu_item_group_item_id_group_id_unique\` (\`item_id\`, \`group_id\`);`);

    this.addSql(`alter table \`calomir_menu_item\` add constraint \`calomir_menu_item_parent_id_foreign\` foreign key (\`parent_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade;`);

    this.addSql(`alter table \`calomir_menu_item_group\` add constraint \`calomir_menu_item_group_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade;`);
    this.addSql(`alter table \`calomir_menu_item_group\` add constraint \`calomir_menu_item_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade;`);
  }

  async down() {
    this.addSql(`alter table \`calomir_menu_item\` drop foreign key \`calomir_menu_item_parent_id_foreign\`;`);
    this.addSql(`alter table \`calomir_menu_item_group\` drop foreign key \`calomir_menu_item_group_item_id_foreign\`;`);

    this.addSql(`drop table if exists \`calomir_menu_item\`;`);
    this.addSql(`drop table if exists \`calomir_menu_item_group\`;`);
  }

}
