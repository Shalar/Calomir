/**
 * Purpose: How Calomir sends email: the SMTP server, the sender, and the address links in emails point to.
 * Responsibilities: Validate and store the settings in system state; keep the SMTP password encrypted with the vault
 *                   and never return it (only whether one is stored); give the transport what it needs.
 * Public APIs: EmailSettingsStore, EmailSettingsView, emailSettingsSchema, SmtpConfig
 * Dependencies: @nestjs/common, zod, ../db, ../secrets/secret-vault, ../system/system-state-store
 * Notes: Links in emails use `publicUrl`, set here by an admin, never the request's Host header: a forged Host would
 *        otherwise make password reset links point somewhere else.
 */
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { DatabaseHandle } from "../db/database-handle.js";
import { SecretVault } from "../secrets/secret-vault.js";
import { SystemStateStore } from "../system/system-state-store.js";

const KEY = "email.settings";
const PASSWORD_CONTEXT = "email.smtp.password";

const storedSchema = z.object({
  enabled: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  security: z.enum(["tls", "starttls", "none"]),
  username: z.string(),
  from: z.string(),
  publicUrl: z.string(),
  passwordCiphertext: z.string().nullable(),
});

/** What an admin sends. `password`: omit to keep the stored one, null to remove it. */
export const emailSettingsSchema = z.object({
  enabled: z.boolean(),
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  security: z.enum(["tls", "starttls", "none"]),
  username: z.string().trim().max(255),
  password: z.string().min(1).max(1024).nullable().optional(),
  from: z.email().max(320),
  publicUrl: z.url({ protocol: /^https?$/ }).max(512).transform((value) => value.replace(/\/+$/, "")),
}).strict();

export type EmailSettingsInput = z.infer<typeof emailSettingsSchema>;

export interface EmailSettingsView {
  readonly enabled: boolean;
  readonly host: string;
  readonly port: number;
  readonly security: "tls" | "starttls" | "none";
  readonly username: string;
  readonly from: string;
  readonly publicUrl: string;
  readonly hasPassword: boolean;
}

/** Everything the transport needs, password decrypted (server side only). */
export interface SmtpConfig {
  readonly host: string;
  readonly port: number;
  readonly security: "tls" | "starttls" | "none";
  readonly username: string;
  readonly password: string | null;
  readonly from: string;
  readonly publicUrl: string;
}

@Injectable()
export class EmailSettingsStore {
  private readonly state = new SystemStateStore();

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(SecretVault) private readonly vault: SecretVault,
  ) {}

  /** The settings (empty and off until an admin sets them up). */
  public async view(): Promise<EmailSettingsView> {
    const stored = await this.state.read(this.database.fork(), KEY, storedSchema);
    if (stored === undefined) {
      return { enabled: false, host: "", port: 587, security: "starttls", username: "", from: "", publicUrl: "", hasPassword: false };
    }
    const { passwordCiphertext, ...rest } = stored;
    return { ...rest, hasPassword: passwordCiphertext !== null };
  }

  public async save(input: EmailSettingsInput): Promise<void> {
    const em = this.database.fork();
    const current = await this.state.read(em, KEY, storedSchema);
    const passwordCiphertext = input.password === undefined ? current?.passwordCiphertext ?? null
      : input.password === null ? null : this.vault.encrypt(input.password, PASSWORD_CONTEXT);
    await this.state.write(em, KEY, {
      enabled: input.enabled, host: input.host, port: input.port, security: input.security, username: input.username,
      from: input.from, publicUrl: input.publicUrl, passwordCiphertext,
    });
  }

  /** The settings to send with, or undefined when email isn't set up or is switched off. */
  public async smtp(): Promise<SmtpConfig | undefined> {
    const stored = await this.state.read(this.database.fork(), KEY, storedSchema);
    if (stored?.enabled !== true) {
      return undefined;
    }
    return {
      host: stored.host, port: stored.port, security: stored.security, username: stored.username, from: stored.from, publicUrl: stored.publicUrl,
      password: stored.passwordCiphertext === null ? null : this.vault.decrypt(stored.passwordCiphertext, PASSWORD_CONTEXT),
    };
  }
}
