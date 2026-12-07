/**
 * Purpose: Unit tests for how Calomir talks to the mail server: each security setting's connection options.
 * Dependencies: vitest, ../../src/email/email-transport
 */
import { describe, expect, it } from "vitest";
import { smtpOptions } from "../../src/email/email-transport.js";

const base = { enabled: true, host: "smtp-relay", port: 587, username: "", password: null, from: "no-reply@example.test", publicUrl: "https://dash.example.test" } as const;

describe("SMTP connection options", () => {
  it("sends plain SMTP for security none, never upgrading to STARTTLS (a local relay's self-signed certificate fails it)", () => {
    expect(smtpOptions({ ...base, security: "none" })).toMatchObject({ secure: false, requireTLS: false, ignoreTLS: true });
    expect(smtpOptions({ ...base, security: "none" })).not.toHaveProperty("auth");
  });

  it("requires STARTTLS, or TLS from the start, when asked, and signs in only with a username", () => {
    expect(smtpOptions({ ...base, security: "starttls" })).toMatchObject({ secure: false, requireTLS: true, ignoreTLS: false });
    expect(smtpOptions({ ...base, port: 465, security: "tls", username: "me", password: "pw" })).toMatchObject({ secure: true, ignoreTLS: false, auth: { user: "me", pass: "pw" } });
  });
});
