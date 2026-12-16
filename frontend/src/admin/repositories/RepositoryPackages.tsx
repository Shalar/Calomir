/**
 * Purpose: The widgets or themes the package repositories offer, with Install / Update, for the widget installation
 *          and themes pages.
 * Responsibilities: List each offered package (title, version, repository, description, what's installed), install
 *                   or update one (asking first when it would replace a package from somewhere else), and report the
 *                   outcome; tell admins who can add repositories where to do that when there are none.
 * Public APIs: RepositoryPackages, AvailablePackage
 * Dependencies: react, react-i18next, ../../api/http, ../use-resource, ../../ui/ConfirmDialog
 * Notes: The server checks the download against the repository's signed index and then like an upload; a widget
 *        installed or updated this way still needs approving before it can call anything.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson, postJson } from "../../api/http.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { useResource } from "../use-resource.js";

export interface AvailablePackage {
  readonly repository: { readonly id: string; readonly name: string };
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly description: string | null;
  readonly installedVersion: string | null;
  readonly state: "install" | "update" | "current" | "elsewhere" | "builtin" | "incompatible";
  /** For "incompatible": the Calomir version it needs. */
  readonly requiresVersion: string | null;
}

export function RepositoryPackages(props: { readonly kind: "widgets" | "themes"; readonly onInstalled: () => Promise<void> }): JSX.Element | null {
  const { t } = useTranslation();
  const offered = useResource(useCallback(() => getJson<AvailablePackage[]>(`/api/admin/repositories/${props.kind}`), [props.kind]));
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<{ readonly text: string; readonly failed: boolean } | undefined>(undefined);
  const [replacing, setReplacing] = useState<AvailablePackage | undefined>(undefined);
  const key = (item: AvailablePackage): string => `${item.repository.id}/${item.id}`;

  const install = async (item: AvailablePackage): Promise<void> => {
    setBusy(key(item));
    setNotice(undefined);
    try {
      await postJson(`/api/admin/repositories/${props.kind}/install`, { repository: item.repository.id, id: item.id });
      setNotice({ text: t(props.kind === "widgets" ? "settings.repositories.installedWidget" : "settings.repositories.installedTheme", { title: item.title, version: item.version }), failed: false });
      await props.onInstalled();
    } catch (caught: unknown) {
      setNotice({ text: errorText(caught), failed: true });
    } finally {
      setBusy(undefined);
      setReplacing(undefined);
      await offered.reload();
    }
  };

  const items = offered.data ?? [];
  if (offered.error !== undefined && items.length === 0) {
    return null;
  }
  return (
    <div className="card wide repository-packages">
      <h2>{t("settings.repositories.fromRepositories")}</h2>
      {notice === undefined ? null : <p className={notice.failed ? "error" : "muted"} role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
      {offered.data !== undefined && items.length === 0 ? <p className="muted">{t("settings.repositories.nothingOffered")}</p> : (
        <ul className="plain-list">
          {items.map((item) => (
            <li key={key(item)} className="repository-package">
              <div>
                <strong>{item.title}</strong> <span className="muted">{t("settings.repositories.versionFrom", { version: item.version, repository: item.repository.name })}</span>
                {item.description === null ? null : <span className="detail-line muted">{item.description}</span>}
                {item.installedVersion === null || item.state === "current" ? null : <span className="detail-line muted">{t("settings.repositories.installedVersion", { version: item.installedVersion })}</span>}
              </div>
              {item.state === "current" ? <span className="muted">{t("settings.repositories.upToDate")}</span>
                : item.state === "builtin" ? <span className="muted">{t("settings.repositories.builtIn")}</span>
                : item.state === "incompatible" ? <span className="muted">{t("settings.repositories.needsVersion", { version: item.requiresVersion ?? "" })}</span>
                : (
                  <button type="button" className={item.state === "update" ? undefined : "secondary"} disabled={busy !== undefined}
                    aria-label={t(`settings.repositories.action.${item.state}Named`, { title: item.title })}
                    onClick={() => { if (item.state === "elsewhere") { setReplacing(item); } else { void install(item); } }}>
                    {busy === key(item) ? t("settings.repositories.installing") : t(`settings.repositories.action.${item.state}`)}
                  </button>
                )}
            </li>
          ))}
        </ul>
      )}
      {replacing === undefined ? null : (
        <ConfirmDialog title={t("settings.repositories.replaceTitle", { title: replacing.title })} message={t("settings.repositories.replaceText", { repository: replacing.repository.name })}
          confirmLabel={t("settings.repositories.action.elsewhere")} onCancel={() => { setReplacing(undefined); }} onConfirm={async () => { await install(replacing); return true; }} />
      )}
    </div>
  );
}
