/**
 * Purpose: Hands a finished message to the mail server.
 * Responsibilities: The MailTransport contract and its SMTP implementation (nodemailer), configured per send from
 *                   the stored settings; the EMAIL_TRANSPORT token so tests can capture messages instead.
 * Public APIs: MailTransport, MailMessage, SmtpMailTransport, EMAIL_TRANSPORT
 * Dependencies: nodemailer, ./email-settings
 * Notes: Plain-text messages only. Failures surface as ServiceCallError with a safe message (never the password).
 */
import { createTransport } from "nodemailer";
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

export class SmtpMailTransport implements MailTransport {
  public async send(config: SmtpConfig, message: MailMessage): Promise<void> {
    const transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.security === "tls",
      requireTLS: config.security === "starttls",
      ...(config.username === "" ? {} : { auth: { user: config.username, pass: config.password ?? "" } }),
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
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
