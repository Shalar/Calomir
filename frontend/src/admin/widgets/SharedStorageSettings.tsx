/**
 * Purpose: The widget editor's shared storage section, for widgets whose manifest declares storage shared by everyone
 *          who sees the widget (a household's list).
 * Responsibilities: Say what it's for (the manifest's purpose) and its size; for a saved widget, show how much is
 *                   used and clear it after a confirmation.
 * Public APIs: SharedStorageSettings
 * Dependencies: react, react-i18next, ../../api/http, ../../ui/ConfirmDialog
 * Notes: The size is the manifest's. Everyone who sees the widget reads it; only those who may change data write it.
 *        Clearing is audited by the server.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, getJson } from "../../api/http.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";

const KB = 1024;
const kb = (bytes: number): string => (bytes / KB).toFixed(bytes % KB === 0 ? 0 : 1);

export function SharedStorageSettings(props: { readonly purpose: string; readonly size: number; readonly widgetId: string | undefined }): JSX.Element {
  const { t } = useTranslation();
  const [used, setUsed] = useState<number | undefined>(undefined);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const { widgetId } = props;
  const load = useCallback((): void => {
    if (widgetId !== undefined) {
      getJson<{ used: number }>(`/api/admin/widgets/${widgetId}/shared-storage`).then((usage) => { setUsed(usage.used); }, (caught: unknown) => { setError(errorText(caught)); });
    }
  }, [widgetId]);
  useEffect(load, [load]);
  const clear = async (): Promise<boolean> => {
    try {
      await deleteJson(`/api/admin/widgets/${widgetId ?? ""}/shared-storage`);
      setClearing(false);
      load();
      return true;
    } catch (caught: unknown) {
      setError(errorText(caught));
      return false;
    }
  };
  return (
    <fieldset className="choice storage-settings">
      <legend>{t("settings.widgetEditor.sharedStorage")}</legend>
      <p className="muted">{t("settings.widgetEditor.sharedStoragePurpose", { purpose: props.purpose, size: kb(props.size) })}</p>
      {used === undefined ? null : (
        <div className="row">
          <span>{t("settings.widgetEditor.sharedStorageUsed", { used: kb(used), size: kb(props.size) })}</span>
          {used === 0 ? null : <button type="button" className="secondary small" onClick={() => { setError(undefined); setClearing(true); }}>{t("settings.widgetEditor.sharedStorageClear")}</button>}
        </div>
      )}
      {error === undefined || clearing ? null : <p className="error" role="alert">{error}</p>}
      {!clearing ? null : (
        <ConfirmDialog title={t("settings.widgetEditor.sharedStorageClearTitle")} message={t("settings.widgetEditor.sharedStorageClearText")}
          confirmLabel={t("settings.widgetEditor.storageClearConfirm")} error={error} onCancel={() => { setClearing(false); setError(undefined); }} onConfirm={clear} />
      )}
    </fieldset>
  );
}
