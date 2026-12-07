/**
 * Purpose: MikroORM entity for a person's own sign-in to one of a widget's services (a service whose manifest says
 *          each person signs in themselves, such as Seerr).
 * Responsibilities: Define calomir_widget_sign_in: the person, the widget, its service entry, the credential's type and
 *                   the encrypted credential, when it was saved and last used.
 * Public APIs: WidgetSignIn, WidgetSignInSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./user.entity
 * Notes: One per person, widget and service entry. The credential is encrypted with the secret vault (context
 *        "sign-in:<id>") and never returned; only that person's calls use it. Rows go with their widget or user.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";
import { Widget } from "./widget.entity.js";

export const WidgetSignInSchema = defineEntity({
  name: "WidgetSignIn",
  tableName: "calomir_widget_sign_in",
  uniques: [{ properties: ["widget", "user", "serviceEntry"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade"),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    serviceEntry: p.uuid(),
    /** "key" or "login". */
    secretType: p.string().length(16),
    secretCipher: p.text().lazy(),
    createdAt: p.datetime().onCreate(() => new Date()),
    lastUsedAt: p.datetime().nullable(),
  },
});

export class WidgetSignIn extends WidgetSignInSchema.class {}
WidgetSignInSchema.setClass(WidgetSignIn);
