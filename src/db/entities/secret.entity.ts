/**
 * Purpose: MikroORM entity for a named secret (an API key) that Calomir holds for widgets.
 * Responsibilities: Define calomir_secret: name, description, its type and service, the encrypted value, a template's
 *                   list and the origins it may be sent to.
 * Public APIs: Secret, SecretSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: The value is encrypted with the secret vault (context "secret:<id>") and never returned, logged or audited.
 *        Widgets only reference a secret by id; Calomir adds it to a request itself, and only when the request goes
 *        to one of allowedOrigins ("scheme://host:port"), so whoever configures a widget can't send it elsewhere.
 *        type is what the value is: "key" (one value), "login" (username and password, stored as JSON), "address"
 *        (an address, whose own origin is its only allowed origin) or "template" (values that fill a templated
 *        address, stored as JSON). With service it's the secret's pair: a widget's service takes one pair.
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
    /** The service it's for, as widget manifests name it ("sonarr"); null for secrets saved before services had names. */
    service: p.string().length(40).nullable(),
    /** A template's list field values (locations, say), in plain: entries choose one. Null otherwise. */
    choices: p.json<string[]>().nullable(),
    valueCipher: p.text().lazy(),
    allowedOrigins: p.json<string[]>(),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class Secret extends SecretSchema.class {}
SecretSchema.setClass(Secret);
