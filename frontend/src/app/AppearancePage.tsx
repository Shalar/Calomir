/**
 * Purpose: A signed-in user's own appearance: which theme, light, dark or following the device, and how cards look.
 * Responsibilities: Offer "Instance default" and then each installed theme as a card with a small live swatch, offer
 *                   the theme's modes plus "Follow my device", and save each choice at once (null = the default).
 * Public APIs: AppearancePage
 * Dependencies: react, ./appearance, ./CardStyleSetting, ../api/http
 * Notes: These are the only per-user customizations (with the app status badges). The swatches use each theme's server-built CSS, scoped by the
 *        data-theme attribute on the swatch itself.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/http.js";
import { useAppearance, type ModeChoice, type ThemeSummary } from "./appearance.js";
import { CardStyleSetting } from "./CardStyleSetting.js";

const MODE_KEYS: Readonly<Record<ModeChoice, "appearance.dark" | "appearance.light" | "appearance.system">> = {
  dark: "appearance.dark",
  light: "appearance.light",
  system: "appearance.system",
};

export function ThemeSwatch(props: { readonly theme: string; readonly mode: string }): JSX.Element {
  return (
    <span className="theme-swatch" data-theme={props.theme} data-mode={props.mode} aria-hidden="true">
      <span className="swatch-surface"><span className="swatch-line" /><span className="swatch-line short" /></span>
      <span className="swatch-accent" />
    </span>
  );
}

export function AppearancePage(): JSX.Element {
  const { t } = useTranslation();
  const { view, choose } = useAppearance();
  const [error, setError] = useState<string | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  // Shown at once while the save is on its way; the server's answer (or the saved value, on failure) replaces it.
  const [pending, setPending] = useState<{ readonly theme: string | null; readonly mode: ModeChoice | null } | undefined>(undefined);
  const preference = pending ?? view.preference ?? { theme: null, mode: null };
  const shownTheme = view.themes.find((theme) => theme.name === (preference.theme ?? view.defaultTheme));

  const save = (theme: string | null, mode: ModeChoice | null): void => {
    setError(undefined);
    setSaved(false);
    setPending({ theme, mode });
    choose(theme, mode).then(
      () => { setSaved(true); },
      (caught: unknown) => { setError(errorText(caught)); },
    ).finally(() => { setPending(undefined); });
  };
  const defaultName = view.themes.find((theme) => theme.name === view.defaultTheme)?.displayName ?? view.defaultTheme;
  const modeOffered = (theme: ThemeSummary | undefined, mode: ModeChoice): boolean => mode === "system" || theme === undefined || theme.modes.length === 0 || theme.modes.includes(mode);

  return (
    <section className="page">
      <h1>{t("appearance.title")}</h1>
      <p className="muted">{t("appearance.intro")}</p>
      {view.themes.filter((theme) => !theme.builtin).map((theme) => <link key={theme.name} rel="stylesheet" href={`/api/themes/${encodeURIComponent(theme.name)}/css`} />)}
      <div className="card choice-group" role="radiogroup" aria-labelledby="appearance-theme">
        <h2 id="appearance-theme" className="choice-heading">{t("appearance.theme")}</h2>
        <label className="choice-row">
          <input type="radio" name="theme" checked={preference.theme === null} onChange={() => { save(null, preference.mode); }} />
          <span>{t("appearance.instanceDefault")} <span className="muted">({defaultName})</span></span>
        </label>
        <div className="theme-choices">
          {view.themes.map((theme) => (
            <label key={theme.name} className="theme-choice">
              <input type="radio" name="theme" checked={preference.theme === theme.name} onChange={() => { save(theme.name, preference.mode); }} />
              <ThemeSwatch theme={theme.name} mode={view.effective.mode} />
              <span className="theme-choice-label">{theme.displayName}{theme.builtin ? <span className="muted"> {t("appearance.builtIn")}</span> : null}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="card choice-group" role="radiogroup" aria-labelledby="appearance-mode">
        <h2 id="appearance-mode" className="choice-heading">{t("appearance.mode")}</h2>
        <div className="mode-choices">
          <label className="choice-row">
            <input type="radio" name="mode" checked={preference.mode === null} onChange={() => { save(preference.theme, null); }} />
            <span>{t("appearance.instanceDefault")} <span className="muted">({t(MODE_KEYS[view.defaultMode])})</span></span>
          </label>
          {(Object.keys(MODE_KEYS) as ModeChoice[]).map((mode) => (
            <label key={mode} className="choice-row">
              <input type="radio" name="mode" checked={preference.mode === mode} disabled={!modeOffered(shownTheme, mode)} onChange={() => { save(preference.theme, mode); }} />
              <span>{t(MODE_KEYS[mode])}</span>
            </label>
          ))}
        </div>
        {shownTheme?.modes.length === 0 ? <p className="muted">{t("appearance.singleLook", { theme: shownTheme.displayName })}</p> : null}
      </div>
      <CardStyleSetting />
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      {saved ? <p className="muted" role="status">{t("appearance.saved")}</p> : null}
    </section>
  );
}
