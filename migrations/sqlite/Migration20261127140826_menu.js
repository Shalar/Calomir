import { Migration } from '@mikro-orm/migrations';

export class Migration20261127140826_menu extends Migration {

  name = 'Migration20261127140826_menu';

  async up() {
    this.addSql(`create table \`calomir_menu_item\` (\`id\` text not null primary key, \`kind\` text not null, \`parent_id\` text null, \`position\` text not null, \`label\` text not null, \`url\` text null, \`open_mode\` text not null default 'frame', \`icon\` text null, \`enabled\` integer not null default true, \`frame_status\` text null, \`version\` integer not null default 1, \`created_at\` datetime not null, \`updated_at\` datetime not null, constraint \`calomir_menu_item_parent_id_foreign\` foreign key (\`parent_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_menu_item_parent_id_index\` on \`calomir_menu_item\` (\`parent_id\`);`);

    this.addSql(`create table \`calomir_menu_item_group\` (\`id\` text not null primary key, \`item_id\` text not null, \`group_id\` text not null, \`rule\` text not null, constraint \`calomir_menu_item_group_item_id_foreign\` foreign key (\`item_id\`) references \`calomir_menu_item\` (\`id\`) on delete cascade, constraint \`calomir_menu_item_group_group_id_foreign\` foreign key (\`group_id\`) references \`calomir_group\` (\`id\`) on delete cascade);`);
    this.addSql(`create index \`calomir_menu_item_group_item_id_index\` on \`calomir_menu_item_group\` (\`item_id\`);`);
    this.addSql(`create index \`calomir_menu_item_group_group_id_index\` on \`calomir_menu_item_group\` (\`group_id\`);`);
    this.addSql(`create unique index \`calomir_menu_item_group_item_id_group_id_unique\` on \`calomir_menu_item_group\` (\`item_id\`, \`group_id\`);`);
  }

  async down() {

    this.addSql(`drop table if exists \`calomir_menu_item\`;`);
    this.addSql(`drop table if exists \`calomir_menu_item_group\`;`);
  }

}
