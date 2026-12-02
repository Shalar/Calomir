/**
 * Purpose: The emails Calomir sends, in each supported language.
 * Responsibilities: Word each message (subject and plain text) for a recipient's language, with the link and names
 *                   filled in.
 * Public APIs: emailMessage, EmailKind, EmailValues
 * Dependencies: ../i18n/languages
 * Notes: Server-side text, so it isn't in the browser catalogs; keep every language complete (the unit test checks
 *        that each kind exists in each language). Messages never contain passwords or anything secret except the
 *        single-use link itself.
 */
import { DEFAULT_LANGUAGE, isSupportedLanguage, type LanguageCode } from "../i18n/languages.js";

export type EmailKind = "verify" | "change" | "changedNotice" | "reset" | "test" | "link";

export interface EmailValues {
  readonly name: string;
  readonly instance: string;
  /** The single-use link (absent for notices and tests). */
  readonly link?: string;
  /** For changedNotice: the new address. */
  readonly email?: string;
  /** For link: the single sign-on provider's name. */
  readonly provider?: string;
}

type Template = (values: EmailValues) => { readonly subject: string; readonly text: string };

const TEMPLATES: Readonly<Record<LanguageCode, Readonly<Record<EmailKind, Template>>>> = {
  en: {
    verify: (v) => ({ subject: `Confirm your email address for ${v.instance}`, text: `Hello ${v.name},\n\nTo confirm that this is your email address in ${v.instance}, open this link within 24 hours:\n\n${v.link ?? ""}\n\nIf you didn't ask for this, you can ignore this email.\n` }),
    change: (v) => ({ subject: `Confirm your new email address for ${v.instance}`, text: `Hello ${v.name},\n\nTo use this address for your account in ${v.instance}, open this link within 24 hours:\n\n${v.link ?? ""}\n\nIf you didn't ask for this, you can ignore this email; nothing changes.\n` }),
    changedNotice: (v) => ({ subject: `Your email address in ${v.instance} is changing`, text: `Hello ${v.name},\n\nSomeone signed in to your account in ${v.instance} asked to change its email address to ${v.email ?? ""}. It changes once that address is confirmed.\n\nIf this wasn't you, change your password and tell your administrator.\n` }),
    reset: (v) => ({ subject: `Reset your password for ${v.instance}`, text: `Hello ${v.name},\n\nTo choose a new password, open this link within one hour:\n\n${v.link ?? ""}\n\nYour other sessions will be signed out. If you didn't ask for this, you can ignore this email; your password stays the same.\n` }),
    test: (v) => ({ subject: `Test email from ${v.instance}`, text: `Hello ${v.name},\n\nThis is a test email from ${v.instance}. Sending email works.\n` }),
    link: (v) => ({ subject: `Link your ${v.provider ?? ""} sign-in to your ${v.instance} account`, text: `Hello ${v.name},\n\nSomeone just signed in to ${v.instance} through ${v.provider ?? ""} with this email address. To link that sign-in to your existing account, open this link within 30 minutes, in the same browser:\n\n${v.link ?? ""}\n\nYour account then signs in only through ${v.provider ?? ""}: its local password and two-factor sign-in are removed. If this wasn't you, ignore this email; nothing is linked.\n` }),
  },
  de: {
    verify: (v) => ({ subject: `Bestätige deine E-Mail-Adresse für ${v.instance}`, text: `Hallo ${v.name},\n\num zu bestätigen, dass dies deine E-Mail-Adresse in ${v.instance} ist, öffne innerhalb von 24 Stunden diesen Link:\n\n${v.link ?? ""}\n\nWenn du das nicht angefordert hast, kannst du diese E-Mail ignorieren.\n` }),
    change: (v) => ({ subject: `Bestätige deine neue E-Mail-Adresse für ${v.instance}`, text: `Hallo ${v.name},\n\num diese Adresse für dein Konto in ${v.instance} zu verwenden, öffne innerhalb von 24 Stunden diesen Link:\n\n${v.link ?? ""}\n\nWenn du das nicht angefordert hast, kannst du diese E-Mail ignorieren; es ändert sich nichts.\n` }),
    changedNotice: (v) => ({ subject: `Deine E-Mail-Adresse in ${v.instance} wird geändert`, text: `Hallo ${v.name},\n\njemand, der in deinem Konto in ${v.instance} angemeldet ist, möchte die E-Mail-Adresse in ${v.email ?? ""} ändern. Sie ändert sich, sobald diese Adresse bestätigt ist.\n\nWarst du das nicht, ändere dein Passwort und informiere deine Administration.\n` }),
    reset: (v) => ({ subject: `Setze dein Passwort für ${v.instance} zurück`, text: `Hallo ${v.name},\n\num ein neues Passwort zu wählen, öffne innerhalb einer Stunde diesen Link:\n\n${v.link ?? ""}\n\nDeine anderen Sitzungen werden abgemeldet. Wenn du das nicht angefordert hast, kannst du diese E-Mail ignorieren; dein Passwort bleibt gleich.\n` }),
    test: (v) => ({ subject: `Test-E-Mail von ${v.instance}`, text: `Hallo ${v.name},\n\ndies ist eine Test-E-Mail von ${v.instance}. Der E-Mail-Versand funktioniert.\n` }),
    link: (v) => ({ subject: `Verknüpfe deine ${v.provider ?? ""}-Anmeldung mit deinem Konto in ${v.instance}`, text: `Hallo ${v.name},\n\ngerade hat sich jemand mit dieser E-Mail-Adresse über ${v.provider ?? ""} bei ${v.instance} angemeldet. Um diese Anmeldung mit deinem bestehenden Konto zu verknüpfen, öffne innerhalb von 30 Minuten im selben Browser diesen Link:\n\n${v.link ?? ""}\n\nDein Konto meldet sich danach nur noch über ${v.provider ?? ""} an: Das lokale Passwort und die Zwei-Faktor-Anmeldung werden entfernt. Warst du das nicht, ignoriere diese E-Mail; es wird nichts verknüpft.\n` }),
  },
};

export function emailMessage(kind: EmailKind, language: string | null | undefined, values: EmailValues): { subject: string; text: string } {
  const code: LanguageCode = isSupportedLanguage(language) ? language : DEFAULT_LANGUAGE;
  return TEMPLATES[code][kind](values);
}

/** For the completeness test. */
export const EMAIL_LANGUAGES = Object.keys(TEMPLATES);
