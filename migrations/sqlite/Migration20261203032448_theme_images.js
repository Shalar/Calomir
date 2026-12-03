import { Migration } from '@mikro-orm/migrations';

export class Migration20261203032448_theme_images extends Migration {

  name = 'Migration20261203032448_theme_images';

  async up() {
    this.addSql(`create table \`calomir_theme_image\` (\`name\` text not null primary key, \`theme\` text not null, \`media_type\` text not null, \`bytes\` blob not null, \`size\` integer not null, \`sha256\` text not null, \`updated_at\` datetime not null);`);
    this.addSql(`create index \`calomir_theme_image_theme_index\` on \`calomir_theme_image\` (\`theme\`);`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_theme_image\`;`);
  }

}
