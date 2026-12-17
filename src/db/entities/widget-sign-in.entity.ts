/**
 * Purpose: MikroORM entity for a person's own sign-in to one of a widget's services (a service whose manifest says
 *          each person signs in themselves, such as Seerr).
 * Responsibilities: Define calomir_widget_sign_in: the person, the widget, its service entry, the credential's type and
 *                   the encrypted credential, the address it was made for, whether it was dropped because that
 *                   address changed, the account id the service said it is, when it was saved and last used.
 * Public APIs: WidgetSignIn, WidgetSignInSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity, ./user.entity
 * Notes: One per person, widget and service entry. The credential is encrypted with the secret vault (context
 *        "sign-in:<id>") and never returned; only that person's calls use it. Rows go with their widget or user. A
 *        credential goes only to the address it was made for: when the entry's address changes, it's erased and the
 *        row kept as "moved", so the person is asked to sign in again and told why.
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
    /** The address it was made for (origin and path); null for one saved before addresses were kept. */
    address: p.string().length(2048).nullable(),
    /** Erased because its entry's address changed: the person must sign in again. */
    moved: p.boolean().default(false),
    /** The person's account id on the service, as its "who am I" said (links made from it go when they sign out). */
    accountId: p.string().length(255).nullable(),
    createdAt: p.datetime().onCreate(() => new Date()),
    lastUsedAt: p.datetime().nullable(),
  },
});

export class WidgetSignIn extends WidgetSignInSchema.class {}
WidgetSignInSchema.setClass(WidgetSignIn);
