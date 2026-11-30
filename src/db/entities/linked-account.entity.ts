/**
 * Purpose: MikroORM entity linking a dashboard user to their account on a service a widget talks to.
 * Responsibilities: Define calomir_linked_account: user, widget, the widget's service entry and the external id.
 * Public APIs: LinkedAccount, LinkedAccountSchema
 * Dependencies: @mikro-orm/core defineEntity, ./user.entity, ./widget.entity
 * Notes: One link per user, widget and service entry. Set by admins (users.manage), never by the user, so nobody can
 *        claim someone else's account. Rows go with the user or the widget.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";
import { Widget } from "./widget.entity.js";

export const LinkedAccountSchema = defineEntity({
  name: "LinkedAccount",
  tableName: "calomir_linked_account",
  uniques: [{ properties: ["user", "widget", "serviceEntry"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade"),
    serviceEntry: p.uuid(),
    externalId: p.string().length(255),
    createdAt: p.datetime().onCreate(() => new Date()),
  },
});

export class LinkedAccount extends LinkedAccountSchema.class {}
LinkedAccountSchema.setClass(LinkedAccount);
