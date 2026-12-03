/**
 * Purpose: MikroORM entity for the images that come with installed theme bundles (a backdrop and an icon).
 * Responsibilities: Define calomir_theme_image: the engine-made name (theme-<theme>-<slot>), the theme it came with,
 *                   the checked file (its media type from its bytes), its size and SHA-256.
 * Public APIs: ThemeImage, ThemeImageSchema
 * Dependencies: @mikro-orm/core defineEntity, ./large-blob.type
 * Notes: Only images that passed the theme engine's bundle checks are stored. Kept in the database so they're part
 *        of the backup; removed with their theme.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { LargeBlobType } from "./large-blob.type.js";

export const ThemeImageSchema = defineEntity({
  name: "ThemeImage",
  tableName: "calomir_theme_image",
  properties: {
    name: p.string().length(128).primary(),
    theme: p.string().length(64).index(),
    mediaType: p.string().length(64),
    bytes: p.blob().type(LargeBlobType).lazy(),
    size: p.integer(),
    sha256: p.string().length(64),
    updatedAt: p.datetime(),
  },
});

export class ThemeImage extends ThemeImageSchema.class {}
ThemeImageSchema.setClass(ThemeImage);
