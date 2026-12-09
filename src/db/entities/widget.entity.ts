/**
 * Purpose: MikroORM entity for one widget on the Home board.
 * Responsibilities: Define calomir_widget: its type (manifest id), title, enabled flag, fractional position,
 *                   settings (validated against the manifest), the admin's width and height on Home, and an
 *                   optimistic-concurrency version.
 * Public APIs: Widget, WidgetSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: `position` is a fractional-index key sorted in code (as for menu items). Settings never hold secrets;
 *        service connections are referenced by id.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";

export const WidgetSchema = defineEntity({
  name: "Widget",
  tableName: "calomir_widget",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    type: p.string().length(64).index(),
    title: p.string().length(128),
    enabled: p.boolean().default(true),
    position: p.string().length(255),
    settings: p.json<unknown>(),
    /** Per-user storage cap in bytes (widgets whose manifest declares storage); null when it has none. */
    storagePerUser: p.integer().nullable(),
    /** Storage cap for the whole widget in bytes; null is unlimited. */
    storageTotal: p.integer().nullable(),
    /** How many sources of their own each person may add; null: what the manifest allows. */
    personalMax: p.integer().nullable(),
    /** Internal origins people's own sources may use; any other address must be public. */
    personalOrigins: p.json<string[]>().nullable(),
    /** The admin's width on Home ("normal", "wide", "full"); null: what the manifest asks for. */
    width: p.string().length(16).nullable(),
    /** The admin's height cap on Home in px; null: the manifest's (or none). */
    maxHeight: p.integer().nullable(),
    version: p.integer().default(1),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class Widget extends WidgetSchema.class {}
WidgetSchema.setClass(Widget);
