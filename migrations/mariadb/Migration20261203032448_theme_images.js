import { Migration } from '@mikro-orm/migrations';

export class Migration20261203032448_theme_images extends Migration {

  name = 'Migration20261203032448_theme_images';

  async up() {
    this.addSql(`create table \`calomir_theme_image\` (\`name\` varchar(128) not null, \`theme\` varchar(64) not null, \`media_type\` varchar(64) not null, \`bytes\` longblob not null, \`size\` int not null, \`sha256\` varchar(64) not null, \`updated_at\` datetime not null, primary key (\`name\`)) default character set utf8mb4 engine = InnoDB;`);
    this.addSql(`alter table \`calomir_theme_image\` add index \`calomir_theme_image_theme_index\` (\`theme\`);`);
  }

  async down() {
    this.addSql(`drop table if exists \`calomir_theme_image\`;`);
  }

}
