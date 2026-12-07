/**
 * Purpose: MikroORM entity for the OAuth app an admin registered at a provider, for one of a widget's services that
 *          people sign in to with OAuth.
 * Responsibilities: Define calomir_oauth_client: the widget, its service entry, the client id and the encrypted client
 *                   secret (if the provider gave one).
 * Public APIs: OAuthClientRow, OAuthClientSchema
 * Dependencies: @mikro-orm/core defineEntity, ./widget.entity
 * Notes: One per widget and service entry. The secret is encrypted with the vault (context "oauth-client:<id>"),
 *        never returned, and only ever sent to the manifest's token and revoke endpoints. It can't read anyone's data
 *        by itself: every token still comes from a person allowing Calomir. Rows go with their widget.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Widget } from "./widget.entity.js";

export const OAuthClientSchema = defineEntity({
  name: "OAuthClientRow",
  tableName: "calomir_oauth_client",
  uniques: [{ properties: ["widget", "serviceEntry"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    widget: () => p.manyToOne(Widget).mapToPk().deleteRule("cascade"),
    serviceEntry: p.uuid(),
    clientId: p.string().length(500),
    secretCipher: p.text().nullable().lazy(),
    createdAt: p.datetime().onCreate(() => new Date()),
  },
});

export class OAuthClientRow extends OAuthClientSchema.class {}
OAuthClientSchema.setClass(OAuthClientRow);
