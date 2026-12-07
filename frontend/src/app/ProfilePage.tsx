/**
 * Purpose: Account → Profile: who you are here, and your interface language.
 * Responsibilities: Show username, display name, email, account type and how this session signed in (read-only),
 *                   and save the language choice (or "my browser's language"), switching at once.
 * Public APIs: ProfilePage
 * Dependencies: react, react-i18next, ../api/http, ../../../src/i18n/languages, ../ui/Field
 * Notes: The display name is changed by administrators. The email address can be confirmed and changed here (EmailSection),
 *        for local accounts.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson, putJson } from "../api/http.js";
import { languageName, resolveLanguage, SUPPORTED_LANGUAGES } from "../../../src/i18n/languages.js";
import { announceLanguageChange, deviceLanguages } from "../i18n/i18n.js";
import { Field } from "../ui/Field.js";
import { EmailSection } from "./EmailSection.js";

interface Profile {
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly source: string;
  readonly sessionMethod: string;
  readonly language: string | null;
}

const SESSION_KEYS = {
  local: "account.sessionLocal",
  oidc: "account.sessionOidc",
  recovery: "account.sessionRecovery",
  "single-user": "account.sessionSingleUser",
} as const;

/** `defaultLanguage`: the instance default, which Automatic falls back to. */
export function ProfilePage(props: { readonly defaultLanguage: string; readonly onLanguageChanged: () => void }): JSX.Element {
  const { t } = useTranslation();
  const [profile, setProfile] = useState<Profile | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    getJson<Profile>("/api/me/profile").then(setProfile, (caught: unknown) => { setError(errorText(caught)); });
  }, []);

  const choose = (language: string | null): void => {
    if (profile === undefined) {
      return;
    }
    setError(undefined);
    setSaved(false);
    setProfile({ ...profile, language });
    putJson("/api/me/language", { language }).then(() => {
      setSaved(true);
      props.onLanguageChanged();
      announceLanguageChange();
    }, (caught: unknown) => { setError(errorText(caught)); });
  };

  if (profile === undefined) {
    return <section className="page" aria-busy={error === undefined}>{error === undefined ? null : <p className="error" role="alert">{error}</p>}</section>;
  }
  // What Automatic gives on this device, so its result is never a surprise.
  const automatic = resolveLanguage(null, deviceLanguages(), props.defaultLanguage);
  const automaticLabel = t(automatic.source === "device" ? "account.automaticFromDevice" : "account.automaticFromDefault", { language: languageName(automatic.code) });
  const sessionKey = SESSION_KEYS[profile.sessionMethod as keyof typeof SESSION_KEYS] as (typeof SESSION_KEYS)[keyof typeof SESSION_KEYS] | undefined;
  return (
    <section className="page">
      <h1>{t("account.profile")}</h1>
      <div className="card">
        <dl className="details">
          <dt>{t("account.username")}</dt><dd>{profile.username}</dd>
          <dt>{t("account.displayName")}</dt><dd>{profile.displayName}</dd>
          <EmailSection email={profile.email} verified={profile.emailVerified} local={profile.source === "local"} />
          <dt>{t("account.source")}</dt><dd>{profile.source === "oidc" ? t("account.sourceOidc") : t("account.sourceLocal")}</dd>
          <dt>{t("account.session")}</dt><dd>{sessionKey === undefined ? profile.sessionMethod : t(sessionKey)}</dd>
        </dl>
        <p className="muted">{t(profile.source === "oidc" ? "account.detailsNoteOidc" : "account.detailsNote")}</p>
      </div>
      <div className="card">
        <Field id="language" label={t("account.language")} help={t("account.languageHint")}>
          {(control) => (
            <select {...control} value={profile.language ?? ""} onChange={(event) => { choose(event.target.value === "" ? null : event.target.value); }}>
              <option value="">{automaticLabel}</option>
              {SUPPORTED_LANGUAGES.map((language) => <option key={language.code} value={language.code} lang={language.code}>{language.name}</option>)}
            </select>
          )}
        </Field>
        {saved ? <p className="muted" role="status">{t("account.saved")}</p> : null}
        {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
