/**
 * Purpose: Sends Calomir's emails to users, in their language, through the configured mail server.
 * Responsibilities: Fill a message for a user (their name and language, the instance name, a link under the
 *                   configured public address) and send it; say whether email is set up.
 * Public APIs: EmailService
 * Dependencies: @nestjs/common, ./email-settings, ./email-transport, ./email-messages, ../preferences, ../themes
 * Notes: Never logs addresses or links. Links are built from the admin-set public address, never the request.
 */
import { Inject, Injectable } from "@nestjs/common";
import { ServiceCallError } from "../errors/app-errors.js";
import { PreferenceService } from "../preferences/preference.service.js";
import { AppearanceService } from "../themes/appearance.service.js";
import { emailMessage, type EmailKind } from "./email-messages.js";
import { EmailSettingsStore, type SmtpConfig } from "./email-settings.js";
import { EMAIL_TRANSPORT, type MailTransport } from "./email-transport.js";

export interface Recipient {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
}

@Injectable()
export class EmailService {
  public constructor(
    @Inject(EmailSettingsStore) private readonly settings: EmailSettingsStore,
    @Inject(EMAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(PreferenceService) private readonly preferences: PreferenceService,
    @Inject(AppearanceService) private readonly appearance: AppearanceService,
  ) {}

  public async configured(): Promise<boolean> {
    return (await this.settings.smtp()) !== undefined;
  }

  /**
   * Sends `kind` to `to` (defaults to the recipient's own address). `link` is a path and token, e.g.
   * { path: "/reset-password", token }, turned into an address under the configured public URL.
   */
  public async send(kind: EmailKind, recipient: Recipient, options: { readonly to?: string; readonly link?: { readonly path: string; readonly token: string }; readonly email?: string; readonly provider?: string } = {}): Promise<void> {
    const config = await this.requireConfig();
    const language = (await this.preferences.stored(recipient.id)).language ?? (await this.preferences.defaults()).language;
    const instance = (await this.appearance.branding()).instanceName;
    const link = options.link === undefined ? undefined : `${config.publicUrl}${options.link.path}?token=${encodeURIComponent(options.link.token)}`;
    const message = emailMessage(kind, language, {
      name: recipient.displayName, instance, ...(link === undefined ? {} : { link }), ...(options.email === undefined ? {} : { email: options.email }),
      ...(options.provider === undefined ? {} : { provider: options.provider }),
    });
    await this.transport.send(config, { to: options.to ?? recipient.email, ...message });
  }

  private async requireConfig(): Promise<SmtpConfig> {
    const config = await this.settings.smtp();
    if (config === undefined) {
      throw new ServiceCallError("Email isn't set up. An administrator sets it up under Settings → System → Email.");
    }
    return config;
  }
}
