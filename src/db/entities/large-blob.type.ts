/**
 * Purpose: A blob column that holds files larger than 64 KB on every database.
 * Responsibilities: Use "longblob" on MariaDB/MySQL (whose plain "blob" stops at 64 KB); the default elsewhere.
 * Public APIs: LargeBlobType
 * Dependencies: @mikro-orm/core
 */
import { BlobType, type EntityProperty, type Platform } from "@mikro-orm/core";

export class LargeBlobType extends BlobType {
  public override getColumnType(prop: EntityProperty, platform: Platform): string {
    return /mysql|mariadb/i.test(platform.constructor.name) ? "longblob" : super.getColumnType(prop, platform);
  }
}
