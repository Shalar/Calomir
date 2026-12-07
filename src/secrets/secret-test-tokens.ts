/**
 * Purpose: Proof that a new secret passed its test: what lets the server refuse a secret nobody tested.
 * Responsibilities: Issue a short-lived token for exactly what was tested (the service, the address and the
 *                   credential), and check a token against what's being saved.
 * Public APIs: SecretTestTokens, TestedSubject, SECRET_TEST_MINUTES
 * Dependencies: @nestjs/common, node:crypto, ./secret-vault, ./credential-codec, ./secret-schemas
 * Notes: Stateless (any instance can check a token another issued): the token is its expiry and an HMAC over the
 *        expiry and the subject, keyed from the vault's key. It holds no part of the credential.
 */
import { timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { credentialSubject } from "./credential-codec.js";
import type { CredentialInput } from "./secret-schemas.js";
import { SecretVault } from "./secret-vault.js";

/** How long a passed test lets the secret be saved. */
export const SECRET_TEST_MINUTES = 15;

/** What a test covered: saving must be for the same service, address and credential (its type included). */
export interface TestedSubject {
  readonly service: string;
  readonly address: string;
  readonly credential: CredentialInput;
}

@Injectable()
export class SecretTestTokens {
  public constructor(@Inject(SecretVault) private readonly vault: SecretVault) {}

  public issue(subject: TestedSubject, now = Date.now()): { readonly token: string; readonly expiresAt: string } {
    const expires = now + SECRET_TEST_MINUTES * 60_000;
    return { token: `${String(expires)}.${this.sign(expires, subject)}`, expiresAt: new Date(expires).toISOString() };
  }

  /** Whether `token` was issued for exactly `subject` and hasn't expired. */
  public verify(token: string, subject: TestedSubject, now = Date.now()): boolean {
    const match = /^(\d{13,16})\.([A-Za-z0-9_-]{43})$/.exec(token);
    const expires = match === null ? NaN : Number(match[1]);
    if (match?.[2] === undefined || !(expires > now)) {
      return false;
    }
    const expected = Buffer.from(this.sign(expires, subject));
    const given = Buffer.from(match[2]);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private sign(expires: number, subject: TestedSubject): string {
    const text = JSON.stringify([String(expires), subject.service, subject.address, credentialSubject(subject.credential)]);
    return this.vault.keyedHash("secret-test", text).toString("base64url");
  }
}
