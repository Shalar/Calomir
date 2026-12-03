/**
 * Purpose: The icon input of the menu entry dialog.
 * Responsibilities: Edit the icon string, preview it live, and say why a fallback is shown.
 * Public APIs: IconField
 * Dependencies: react, @diademwom/react-icon-resolver
 * Notes: The preview resolves in the browser with the shared configuration. Icons from other sites are
 *        grabbed by the server when the entry is saved, so their preview appears after saving.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Icon, useIconExplanation } from "@diademwom/react-icon-resolver";

/** Reasons the resolver can give for showing a placeholder (translated under settings.menu.iconReasons). */
const REASONS = ["unrecognized", "provider-disabled", "unknown-icon", "unsafe", "too-long", "missing-context", "license-required"] as const;

/** `customIcons`: the instance's own icons, offered as one-click choices (`custom:<name>`). */
export function IconField(props: { readonly value: string; readonly url: string; readonly onChange: (value: string) => void; readonly customIcons?: readonly string[] }): JSX.Element {
  const { t } = useTranslation();
  const trimmed = props.value.trim();
  const context = props.url.trim() === "" ? {} : { url: props.url.trim() };
  const explanation = useIconExplanation(trimmed === "" ? "" : trimmed, context);
  const reason = REASONS.find((known) => known === explanation.reason);
  return (
    <>
      <label htmlFor="entry-icon">{t("settings.menu.icon")}</label>
      <div className="icon-field">
        <span className="icon-preview" aria-hidden="true">{trimmed === "" ? null : <Icon value={trimmed} context={context} size={28} tint={/^(mdi|si)-/.test(trimmed)} />}</span>
        <input id="entry-icon" type="text" maxLength={255} placeholder={t("settings.menu.iconPlaceholder")}
          value={props.value} onChange={(event) => { props.onChange(event.target.value); }} />
      </div>
      {(props.customIcons ?? []).length === 0 ? null : (
        <div className="custom-icon-picker" role="group" aria-label={t("settings.menu.yourIcons")}>
          <span className="muted">{t("settings.menu.yourIcons")}</span>
          {(props.customIcons ?? []).map((name) => (
            <button key={name} type="button" className={`secondary small${trimmed === `custom:${name}` ? " active" : ""}`} aria-pressed={trimmed === `custom:${name}`}
              onClick={() => { props.onChange(`custom:${name}`); }}>
              <Icon value={`custom:${name}`} size={18} /> {name}
            </button>
          ))}
        </div>
      )}
      {trimmed !== "" && explanation.usedFallback
        ? <p className="muted">{t("settings.menu.iconPlaceholderShown", { reason: reason === undefined ? explanation.message ?? t("settings.menu.iconCantShow") : t(`settings.menu.iconReasons.${reason}`) })}</p>
        : <p className="muted">{t("settings.menu.iconPrefixes")} <code>mdi-</code> Material Design, <code>si-</code> Simple Icons, <code>hl-</code> dashboard-icons, <code>sh-</code> selfh.st, <code>fa-</code> Font Awesome; {t("settings.menu.iconOr")} <code>favicon</code>, <code>generative</code>, {t("settings.menu.iconEmoji")}</p>}
    </>
  );
}
