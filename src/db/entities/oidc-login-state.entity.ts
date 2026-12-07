/**
 * Purpose: MikroORM entity for an OIDC sign-in in progress (between redirect and callback).
 * Responsibilities: Define calomir_oidc_login_state: hashed state, encrypted PKCE verifier and nonce, and expiry.
 * Public APIs: OidcLoginState, OidcLoginStateSchema
 * Dependencies: @mikro-orm/core defineEntity, ./oidc-provider.entity
 * Notes: Single use: the callback deletes the row before exchanging the code. Expires after 10 minutes. `silent` marks
 *        an automatic attempt (prompt=none): if the provider has no session, the callback moves on instead of failing.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { OidcProvider } from "./oidc-provider.entity.js";

export const OidcLoginStateSchema = defineEntity({
  name: "OidcLoginState",
  tableName: "calomir_oidc_login_state",
  properties: {
    id: p.string().length(64).primary(),
    provider: () => p.manyToOne(OidcProvider).mapToPk().deleteRule("cascade"),
    /** Encrypted with the vault (context "oidc-state:<id>:verifier"), like the nonce. */
    codeVerifier: p.text(),
    nonce: p.text(),
    returnTo: p.string().length(512),
    silent: p.boolean().default(false),
    expiresAt: p.datetime().index(),
  },
});

export class OidcLoginState extends OidcLoginStateSchema.class {}
OidcLoginStateSchema.setClass(OidcLoginState);
