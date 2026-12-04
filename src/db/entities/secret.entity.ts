/**
 * Purpose: MikroORM entity for a named secret (an API key) that Calomir holds for widgets.
 * Responsibilities: Define calomir_secret: name, description, its type, the encrypted value and the origins it may be
 *                   sent to.
 * Public APIs: Secret, SecretSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: The value is encrypted with the secret vault (context "secret:<id>") and never returned, logged or audited.
 *        Widgets only reference a secret by id; Calomir adds it to a request itself, and only when the request goes
 *        to one of allowedOrigins ("scheme://host:port"), so whoever configures a widget can't send it elsewhere.
 *        type is what the value is: "key" (one value), "login" (username and password, stored as JSON) or "address"
 *        (a private address, whose own origin is its only allowed origin). A widget's service takes one type.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";

export const SecretSchema = defineEntity({
  name: "Secret",
  tableName: "calomir_secret",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    name: p.string().length(128).unique(),
    description: p.string().length(500).default(""),
    type: p.string().length(16).default("key"),
    valueCipher: p.text().lazy(),
    allowedOrigins: p.json<string[]>(),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class Secret extends SecretSchema.class {}
SecretSchema.setClass(Secret);
