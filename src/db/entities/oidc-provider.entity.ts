/**
 * Purpose: MikroORM entity for an OpenID Connect provider, stored as data so it can change without a redeploy.
 * Responsibilities: Define calomir_oidc_provider: issuer, client credentials (secret encrypted), scopes and claim names.
 * Public APIs: OidcProvider, OidcProviderSchema
 * Dependencies: @mikro-orm/core defineEntity
 * Notes: clientSecretCiphertext is SecretVault output; the plain secret never reaches the browser. `position` places the
 *        provider in the sign-in order (a fractional-index key, sorted in code); null until the order is first changed.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";

export const OidcProviderSchema = defineEntity({
  name: "OidcProvider",
  tableName: "calomir_oidc_provider",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    slug: p.string().length(64).unique(),
    displayName: p.string().length(128),
    issuer: p.string().length(512),
    clientId: p.string().length(256),
    clientSecretCiphertext: p.text().nullable(),
    scopes: p.string().length(512).default("openid profile email"),
    groupsClaim: p.string().length(128).default("groups"),
    usernameClaim: p.string().length(128).default("preferred_username"),
    enabled: p.boolean().default(true),
    /** Place in the sign-in order (see SignInOrderService); null sorts after placed methods, by name (below Local accounts until the order is first changed). */
    position: p.string().length(255).nullable(),
    /** Allows an http:// issuer. Off by default; meant for IdPs on a trusted LAN or for tests. */
    allowInsecureHttp: p.boolean().default(false),
    /**
     * At first sign-in, link to the one local user with the same email, if the provider says it's verified.
     * Off by default: only turn it on for a provider whose email addresses you trust.
     */
    linkByVerifiedEmail: p.boolean().default(false),
    /**
     * Treat this provider's email addresses as its owners' even when it says they're unverified, so a first
     * sign-in links straight to a local user whose same address is confirmed in Calomir (no emailed link). Off by
     * default: only for a provider where the admin controls every account's email.
     */
    trustEmails: p.boolean().default(false),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});

export class OidcProvider extends OidcProviderSchema.class {}
OidcProviderSchema.setClass(OidcProvider);
