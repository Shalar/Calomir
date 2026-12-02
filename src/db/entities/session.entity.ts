/**
 * Purpose: MikroORM entity for a server-side sign-in session.
 * Responsibilities: Define calomir_session. The browser holds a random token; only its SHA-256 is stored.
 * Public APIs: Session, SessionSchema, SessionMethod
 * Dependencies: @mikro-orm/core defineEntity, ./user.entity
 * Notes: OIDC sessions also keep the provider, encrypted refresh token, IdP session id (for back-channel
 *        logout) and when the IdP last confirmed the account.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { OidcProvider } from "./oidc-provider.entity.js";
import { User } from "./user.entity.js";

export type SessionMethod = "local" | "oidc" | "recovery" | "single-user";

export const SessionSchema = defineEntity({
  name: "Session",
  tableName: "calomir_session",
  properties: {
    id: p.string().length(64).primary(),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    createdAt: p.datetime().onCreate(() => new Date()),
    expiresAt: p.datetime().index(),
    lastSeenAt: p.datetime(),
    ipAddress: p.string().length(64).nullable(),
    userAgent: p.string().length(512).nullable(),
    method: p.string().length(16).$type<SessionMethod>().default("local"),
    provider: () => p.manyToOne(OidcProvider).mapToPk().deleteRule("cascade").nullable(),
    refreshTokenCiphertext: p.text().nullable(),
    /** The provider's ID token (vault-encrypted), kept only as id_token_hint for signing out of the provider. */
    idTokenCiphertext: p.text().nullable(),
    idpSessionId: p.string().length(255).nullable().index(),
    idpSubject: p.string().length(255).nullable(),
    lastValidatedAt: p.datetime().nullable(),
    /** "See as": while set, menus and widgets are built for this group, user or signed-out visitor (read only). */
    previewKind: p.string().length(8).$type<PreviewKind>().nullable(),
    /** The previewed group's or user's id; null for a signed-out visitor. */
    previewTarget: p.uuid().nullable(),
  },
});

export type PreviewKind = "group" | "user" | "guest";

export class Session extends SessionSchema.class {}
SessionSchema.setClass(Session);
