/**
 * Purpose: MikroORM entity for the instance's own uploaded icons, used as `custom-<name>`.
 * Responsibilities: Define calomir_icon: a unique name, the checked file (its media type from its bytes), its size and
 *                   SHA-256, and who uploaded it when.
 * Public APIs: CustomIcon, CustomIconSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: Kept in the database (not the data volume) so they're part of the backup and shared by every instance.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { LargeBlobType } from "./large-blob.type.js";

export const CustomIconSchema = defineEntity({
  name: "CustomIcon",
  tableName: "calomir_icon",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    name: p.string().length(64).unique(),
    mediaType: p.string().length(64),
    bytes: p.blob().type(LargeBlobType).lazy(),
    size: p.integer(),
    sha256: p.string().length(64),
    uploadedBy: p.string().length(128).nullable(),
    uploadedAt: p.datetime(),
    updatedAt: p.datetime(),
  },
});

export class CustomIcon extends CustomIconSchema.class {}
CustomIconSchema.setClass(CustomIcon);
