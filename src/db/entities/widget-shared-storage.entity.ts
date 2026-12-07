/**
 * Purpose: MikroORM entity for widgets' shared storage: values everyone who sees a widget reads (a household's list).
 * Responsibilities: Define calomir_widget_shared_storage: one value per widget and key, its counted size, and who
 *                   last changed it.
 * Public APIs: WidgetSharedStorage, WidgetSharedStorageSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./user.entity
 * Notes: Only widgets whose manifest declares sharedStorage get any. Rows go with their widget; `updatedBy` is
 *        emptied when that user goes. Sizes count like per-user storage's (key and JSON value plus an overhead).
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";
import { Widget } from "./widget.entity.js";

export const WidgetSharedStorageSchema = defineEntity({
  name: "WidgetSharedStorage",
  tableName: "calomir_widget_shared_storage",
  uniques: [{ properties: ["widget", "key"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade"),
    key: p.string().length(64),
    value: p.json<unknown>(),
    size: p.integer(),
    updatedAt: p.datetime().onCreate(() => new Date()),
    updatedBy: () => p.manyToOne(User).mapToPk().deleteRule("set null").nullable(),
  },
});

export class WidgetSharedStorage extends WidgetSharedStorageSchema.class {}
WidgetSharedStorageSchema.setClass(WidgetSharedStorage);
