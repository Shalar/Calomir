/**
 * Purpose: MikroORM entity for one file of an uploaded widget package's user interface.
 * Responsibilities: Define calomir_widget_file: package, path inside ui/, content type and bytes.
 * Public APIs: WidgetFile, WidgetFileSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget-package.entity
 * Notes: Stored in the database so every instance serves the same files (longblob on MariaDB, whose blob is 64 KB). Paths were checked at upload (no "..",
 *        no absolute paths, allowed types only). Served from /api/widget-ui with a strict CSP; never as same-origin
 *        content (the iframe is sandboxed without allow-same-origin).
 */
import { BlobType, defineEntity, p, type EntityProperty, type Platform } from "@mikro-orm/core";
import { WidgetPackage } from "./widget-package.entity.js";

/** A blob that can hold a whole UI file: MariaDB/MySQL's plain "blob" stops at 64 KB, so use longblob there. */
class LargeBlobType extends BlobType {
  public override getColumnType(prop: EntityProperty, platform: Platform): string {
    return /mysql|mariadb/i.test(platform.constructor.name) ? "longblob" : super.getColumnType(prop, platform);
  }
}

export const WidgetFileSchema = defineEntity({
  name: "WidgetFile",
  tableName: "calomir_widget_file",
  properties: {
    package: () => p.manyToOne(WidgetPackage).mapToPk().deleteRule("cascade").primary(),
    path: p.string().length(255).primary(),
    contentType: p.string().length(64),
    content: p.blob().type(LargeBlobType).lazy(),
  },
});

export class WidgetFile extends WidgetFileSchema.class {}
WidgetFileSchema.setClass(WidgetFile);
