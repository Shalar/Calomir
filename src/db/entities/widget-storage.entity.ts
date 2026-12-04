/**
 * Purpose: MikroORM entity for widgets' per-user storage.
 * Responsibilities: Define calomir_widget_storage: one value per widget, user and key, with its counted size.
 * Public APIs: WidgetStorage, WidgetStorageSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./user.entity
 * Notes: Only widgets whose manifest declares storage get any. Rows go with their widget or user (cascade). `size` is
 *        what counts against the caps (key and JSON value in UTF-8 bytes, plus a fixed overhead), kept so usage
 *        sums without reading values.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";
import { Widget } from "./widget.entity.js";

export const WidgetStorageSchema = defineEntity({
  name: "WidgetStorage",
  tableName: "calomir_widget_storage",
  uniques: [{ properties: ["widget", "user", "key"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade"),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    key: p.string().length(64),
    value: p.json<unknown>(),
    size: p.integer(),
    updatedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class WidgetStorage extends WidgetStorageSchema.class {}
WidgetStorageSchema.setClass(WidgetStorage);
