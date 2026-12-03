/**
 * Purpose: The theme builder's live preview: a small page in each of the theme's modes.
 * Responsibilities: Apply the preview CSS the server's check returned (scoped to [data-theme-preview]) and show the
 *                   page background with its backdrop, a header bar with the theme icon, a card with every kind of text, a button, an
 *                   input, and the status colours.
 * Public APIs: ThemeBuilderPreview
 * Dependencies: react, react-i18next
 * Notes: The CSS comes from the server's theme engine and is set as text, never as HTML. Until the first check
 *        answers, the preview keeps the page's own theme.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";

const STATUSES = ["danger", "warning", "success", "info"] as const;

export function ThemeBuilderPreview(props: { readonly name: string; readonly css: string; readonly modes: readonly string[]; readonly current: string }): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="builder-preview" aria-label={t("settings.themes.builder.preview")}>
      <style>{props.css}</style>
      {props.modes.map((mode) => (
        <div key={mode} className={`builder-page${mode === props.current ? " current" : ""}`} data-theme-preview={props.name} {...(mode === "default" ? {} : { "data-mode": mode })}>
          <div className="builder-page-header">
            <span className="builder-page-brand"><span className="builder-page-icon" aria-hidden="true" />{t("settings.themes.builder.previewBrand")}</span>
            <span className="builder-page-mode">{mode === "default" ? t("settings.themes.builder.oneLook") : t(`settings.branding.modes.${mode === "light" ? "light" : "dark"}`)}</span>
          </div>
          <div className="builder-page-card">
            <strong>{t("settings.themes.builder.previewTitle")}</strong>
            <span>{t("settings.themes.install.previewText")}</span>
            <span className="builder-page-secondary">{t("settings.themes.builder.previewSecondary")}</span>
            <span className="builder-page-muted">{t("settings.themes.install.previewMuted")}</span>
            <span className="builder-page-input">{t("settings.themes.builder.previewInput")}</span>
            <span className="builder-page-actions">
              <span className="builder-page-button">{t("settings.themes.install.previewButton")}</span>
              <span className="builder-page-soft">{t("settings.themes.builder.previewSoft")}</span>
            </span>
            <span className="builder-page-statuses">
              {STATUSES.map((status) => <span key={status} className={`builder-page-status status-${status}`}>{t(`settings.themes.builder.status.${status}`)}</span>)}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
