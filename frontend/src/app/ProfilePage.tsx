/**
 * Purpose: Account → Profile: who you are here, and your interface language.
 * Responsibilities: Show username, display name, email, account type and how this session signed in (read-only),
 *                   and save the language choice (or "my browser's language"), switching at once.
 * Public APIs: ProfilePage
 * Dependencies: react, react-i18next, ../api/http, ../../../src/i18n/languages
 * Notes: Name and email are changed by administrators for now; a self-set email will need verification first.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson, putJson } from "../api/http.js";
import { SUPPORTED_LANGUAGES } from "../../../src/i18n/languages.js";

interface Profile {
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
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

export function ProfilePage(props: { readonly onLanguageChanged: () => void }): JSX.Element {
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
    }, (caught: unknown) => { setError(errorText(caught)); });
  };

  if (profile === undefined) {
    return <section className="page" aria-busy={error === undefined}>{error === undefined ? null : <p className="error" role="alert">{error}</p>}</section>;
  }
  const sessionKey = SESSION_KEYS[profile.sessionMethod as keyof typeof SESSION_KEYS] as (typeof SESSION_KEYS)[keyof typeof SESSION_KEYS] | undefined;
  return (
    <section className="page">
      <h1>{t("account.profile")}</h1>
      <div className="card">
        <dl className="details">
          <dt>{t("account.username")}</dt><dd>{profile.username}</dd>
          <dt>{t("account.displayName")}</dt><dd>{profile.displayName}</dd>
          <dt>{t("account.email")}</dt><dd>{profile.email ?? <span className="muted">{t("account.noEmail")}</span>}</dd>
          <dt>{t("account.source")}</dt><dd>{profile.source === "oidc" ? t("account.sourceOidc") : t("account.sourceLocal")}</dd>
          <dt>{t("account.session")}</dt><dd>{sessionKey === undefined ? profile.sessionMethod : t(sessionKey)}</dd>
        </dl>
        <p className="muted">{t("account.detailsNote")}</p>
      </div>
      <div className="card">
        <label htmlFor="language">{t("account.language")}</label>
        <select id="language" value={profile.language ?? ""} onChange={(event) => { choose(event.target.value === "" ? null : event.target.value); }}>
          <option value="">{t("account.automaticLanguage")}</option>
          {SUPPORTED_LANGUAGES.map((language) => <option key={language.code} value={language.code} lang={language.code}>{language.name}</option>)}
        </select>
        <p className="muted">{t("account.languageHint")}</p>
        {saved ? <p className="muted" role="status">{t("account.saved")}</p> : null}
        {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
