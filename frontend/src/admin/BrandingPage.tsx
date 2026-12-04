/**
 * Purpose: Settings → Appearance → Branding and defaults.
 * Responsibilities: Edit the instance name and logo (an icon string, or the Calomir logo) and the defaults visitors and
 *                   new users get: theme, mode and language.
 * Public APIs: BrandingPage
 * Dependencies: react, react-i18next, @diademwom/react-icon-resolver, ../api/http, ./use-resource, ../app/appearance,
 *               ../ui/Field, ../ui/SaveStatus
 * Notes: Needs appearance.manage; the server checks every request. The defaults are Guest's preferences, which
 *        everyone falls back to; users still choose their own.
 */
import { Icon } from "@diademwom/react-icon-resolver";
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { SUPPORTED_LANGUAGES } from "../../../src/i18n/languages.js";
import { getJson, putJson } from "../api/http.js";
import { useAppearance, type ModeChoice, type ThemeSummary } from "../app/appearance.js";
import { Field } from "../ui/Field.js";
import { SaveStatus } from "../ui/SaveStatus.js";
import { useResource } from "./use-resource.js";

interface AppearanceSettings {
  readonly instanceName: string;
  readonly logo: string | null;
  readonly defaultTheme: string;
  readonly defaultMode: ModeChoice;
  readonly defaultLanguage: string;
}

export function BrandingPage(): JSX.Element {
  const { t } = useTranslation();
  const { reload: reloadAppearance } = useAppearance();
  const settings = useResource(useCallback(() => getJson<AppearanceSettings>("/api/admin/appearance"), []));
  const themes = useResource(useCallback(() => getJson<ThemeSummary[]>("/api/admin/themes"), []));
  const [draft, setDraft] = useState<AppearanceSettings | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (settings.data !== undefined) { setDraft(settings.data); } }, [settings.data]);
  const update = (change: Partial<AppearanceSettings>): void => {
    if (draft !== undefined) {
      setDraft({ ...draft, ...change });
      setSaved(false);
    }
  };
  const save = async (): Promise<void> => {
    if (draft === undefined) {
      return;
    }
    setSaved(false);
    if (await settings.act(() => putJson("/api/admin/appearance", { ...draft, logo: draft.logo?.trim() === "" ? null : draft.logo }))) {
      setSaved(true);
      await reloadAppearance();
    }
  };
  const list = themes.data ?? [];
  const chosen = list.find((theme) => theme.name === draft?.defaultTheme);

  return (
    <section className="page appearance-admin">
      <h1>{t("settings.pages.branding")}</h1>
      {draft === undefined ? <p aria-busy="true">{t("common.loading")}</p> : (
        <form className="card" aria-label={t("settings.pages.branding")} onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <p className="muted">{t("settings.branding.intro")}</p>
          <Field id="instanceName" label={t("settings.branding.name")}>
            {(control) => <input {...control} type="text" maxLength={64} value={draft.instanceName} onChange={(event) => { update({ instanceName: event.target.value }); }} />}
          </Field>
          <Field id="logo" label={t("settings.branding.logo")} optional help={t("settings.branding.logoHelp")}>
            {(control) => (
              <div className="row">
                <input {...control} type="text" placeholder={t("settings.branding.logoPlaceholder")} value={draft.logo ?? ""} onChange={(event) => { update({ logo: event.target.value }); }} />
                <span className="logo-preview" aria-hidden="true">
                  {draft.logo === null || draft.logo.trim() === "" ? <img src="/brand/calomir-logo-color.svg" width={28} height={28} alt="" /> : <Icon value={draft.logo.trim()} size={28} />}
                </span>
              </div>
            )}
          </Field>
          <Field id="defaultTheme" label={t("settings.branding.defaultTheme")}>
            {(control) => (
              <select {...control} value={draft.defaultTheme} onChange={(event) => { update({ defaultTheme: event.target.value }); }}>
                {list.map((theme) => <option key={theme.name} value={theme.name}>{theme.displayName}</option>)}
              </select>
            )}
          </Field>
          <Field id="defaultMode" label={t("settings.branding.defaultMode")}>
            {(control) => (
              <select {...control} value={draft.defaultMode} onChange={(event) => { update({ defaultMode: event.target.value as ModeChoice }); }}>
                {(["dark", "light"] as const).filter((mode) => chosen === undefined || chosen.modes.length === 0 || chosen.modes.includes(mode))
                  .map((mode) => <option key={mode} value={mode}>{t(`settings.branding.modes.${mode}`)}</option>)}
                <option value="system">{t("settings.branding.modes.system")}</option>
              </select>
            )}
          </Field>
          <Field id="defaultLanguage" label={t("settings.branding.defaultLanguage")} help={t("settings.branding.languageHelp")}>
            {(control) => (
              <select {...control} value={draft.defaultLanguage} onChange={(event) => { update({ defaultLanguage: event.target.value }); }}>
                {SUPPORTED_LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.name}</option>)}
              </select>
            )}
          </Field>
          <div className="row"><button type="submit">{t("common.save")}</button><SaveStatus shown={saved} /></div>
          {settings.error === undefined ? null : <p className="error" role="alert">{settings.error}</p>}
        </form>
      )}
    </section>
  );
}
