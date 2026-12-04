/**
 * Purpose: MikroORM entity for people's own sources in a widget (personal services, such as their own calendar feeds).
 * Responsibilities: Define calomir_widget_personal_source: the owner, widget, name, kind, address and encrypted
 *                   credential, when it was added and last used, and whether an admin removed it.
 * Public APIs: WidgetPersonalSource, WidgetPersonalSourceSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./user.entity
 * Notes: The credential is encrypted with the secret vault (context "personal:<id>") and never returned. The name is
 *        the owner's own and never shown to admins (they see a pseudonym). When an admin removes a source, its address
 *        and credential are wiped and `removedAt` is set, so the owner sees "Removed by an administrator" until they
 *        dismiss it. Rows go with their widget or user (cascade).
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";
import { Widget } from "./widget.entity.js";

export const WidgetPersonalSourceSchema = defineEntity({
  name: "WidgetPersonalSource",
  tableName: "calomir_widget_personal_source",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade").index(),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    name: p.string().length(64),
    kind: p.string().length(40),
    url: p.text(),
    /** The credential's type ("key", "login", "address"), or null for a kind that takes none. */
    secretType: p.string().length(16).nullable(),
    secretCipher: p.text().nullable().lazy(),
    createdAt: p.datetime().onCreate(() => new Date()),
    lastUsedAt: p.datetime().nullable(),
    removedAt: p.datetime().nullable(),
  },
});

export class WidgetPersonalSource extends WidgetPersonalSourceSchema.class {}
WidgetPersonalSourceSchema.setClass(WidgetPersonalSource);
