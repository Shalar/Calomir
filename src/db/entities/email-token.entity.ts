/**
 * Purpose: MikroORM entity for single-use links sent by email: confirming an address, changing it, resetting a password.
 * Responsibilities: Define calomir_email_token: the token's hash (never the token), its purpose, the address it was
 *                   sent to, and when it expires and was used.
 * Public APIs: EmailToken, EmailTokenSchema, EmailTokenPurpose
 * Dependencies: @mikro-orm/core defineEntity, ./user.entity
 * Notes: Tokens are random 256-bit values; only their SHA-256 is stored, like session tokens. Each is used once, is
 *        short-lived, and a newer token for the same user and purpose replaces older ones.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { User } from "./user.entity.js";

/** link: a first single sign-on waiting for the owner of a local account's confirmed address to link the two. */
export type EmailTokenPurpose = "verify" | "change" | "reset" | "link";

export const EmailTokenSchema = defineEntity({
  name: "EmailToken",
  tableName: "calomir_email_token",
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    tokenHash: p.string().length(64).unique(),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    purpose: p.string().length(16).$type<EmailTokenPurpose>(),
    /** The address the link went to (for "change", the new address it confirms). */
    email: p.string().length(320),
    /** link: SHA-256 of the cookie that ties the link to the browser that signed in. */
    bindingHash: p.string().length(64).nullable().index(),
    /** link: the pending sign-in (provider, claims, provider tokens), encrypted with the vault. */
    payloadCiphertext: p.text().nullable(),
    expiresAt: p.datetime(),
    usedAt: p.datetime().nullable(),
    createdAt: p.datetime().onCreate(() => new Date()),
  },
});

export class EmailToken extends EmailTokenSchema.class {}
EmailTokenSchema.setClass(EmailToken);
