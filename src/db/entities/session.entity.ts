/**
 * Purpose: MikroORM entity for a server-side sign-in session.
 * Responsibilities: Define calomir_session. The browser holds a random token; only its SHA-256 is stored.
 * Public APIs: Session, SessionSchema
 * Dependencies: @mikro-orm/core defineEntity, ./user.entity
 * Notes: OIDC refresh state is added in stage 2.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";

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
  },
});

export class Session extends SessionSchema.class {}
SessionSchema.setClass(Session);
