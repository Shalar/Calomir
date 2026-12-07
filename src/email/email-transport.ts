/**
 * Purpose: Hands a finished message to the mail server.
 * Responsibilities: The MailTransport contract and its SMTP implementation (nodemailer), configured per send from
 *                   the stored settings; the EMAIL_TRANSPORT token so tests can capture messages instead.
 * Public APIs: MailTransport, MailMessage, SmtpMailTransport, smtpOptions, EMAIL_TRANSPORT
 * Dependencies: nodemailer, ./email-settings
 * Notes: Plain-text messages only. Security "none" is plain SMTP, never upgraded (for a local relay). Failures surface as ServiceCallError with a safe message (never the password).
 */
import { createTransport } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport/index.js";
import { ServiceCallError } from "../errors/app-errors.js";
import type { SmtpConfig } from "./email-settings.js";

export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export interface MailTransport {
  send(config: SmtpConfig, message: MailMessage): Promise<void>;
}

export const EMAIL_TRANSPORT = Symbol("EmailTransport");

/**
 * nodemailer's options for a config. "none" is plain SMTP: without ignoreTLS, nodemailer upgrades to STARTTLS
 * whenever the server offers it, and a local relay's self-signed certificate then fails the connection.
 */
export function smtpOptions(config: SmtpConfig): SMTPTransport.Options {
  return {
    host: config.host,
    port: config.port,
    secure: config.security === "tls",
    requireTLS: config.security === "starttls",
    ignoreTLS: config.security === "none",
    ...(config.username === "" ? {} : { auth: { user: config.username, pass: config.password ?? "" } }),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  };
}

export class SmtpMailTransport implements MailTransport {
  public async send(config: SmtpConfig, message: MailMessage): Promise<void> {
    const transport = createTransport(smtpOptions(config));
    try {
      await transport.sendMail({ from: config.from, to: message.to, subject: message.subject, text: message.text });
    } catch (error: unknown) {
      const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "unknown";
      throw new ServiceCallError(`The mail server refused or couldn't be reached (${code}).`);
    } finally {
      transport.close();
    }
  }
}
