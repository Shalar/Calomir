/**
 * Purpose: Account → Appearance: whether apps' up/down badges show on menu icons, for people with menu.status.
 * Responsibilities: A switch saved at once (PUT /api/me/menu-status), then the session's view reloads.
 * Public APIs: AppStatusSetting
 * Dependencies: react, react-i18next, ../api/http, ../ui/Switch
 * Notes: Shown only to holders of menu.status; the server needs the permission for the badges whatever this says.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, putJson } from "../api/http.js";
import { Switch } from "../ui/Switch.js";

export function AppStatusSetting(props: { readonly on: boolean; readonly onChanged: () => void }): JSX.Element {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const change = (on: boolean): void => {
    setBusy(true);
    setError(undefined);
    putJson("/api/me/menu-status", { menuStatus: on }).then(props.onChanged, (caught: unknown) => { setError(errorText(caught)); }).finally(() => { setBusy(false); });
  };
  return (
    <section className="page">
      <h2>{t("appearance.appStatusTitle")}</h2>
      <div className="row">
        <Switch checked={props.on} label={t("appearance.appStatus")} disabled={busy} onChange={change} />
        <span>{t("appearance.appStatus")}</span>
      </div>
      <p className="muted">{t("appearance.appStatusHelp")}</p>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
    </section>
  );
}
