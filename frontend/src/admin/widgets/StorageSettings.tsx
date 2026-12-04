/**
 * Purpose: The widget editor's storage section, for widgets whose manifest declares per-user storage.
 * Responsibilities: Say what the storage is for (the manifest's purpose); edit the per-user and total limits in KB
 *                   (the total empty means unlimited); for a saved widget, show usage per person and clear one
 *                   person's data or everyone's after a confirmation.
 * Public APIs: StorageSettings, StorageLimits
 * Dependencies: react, react-i18next, ../../api/http, ../../ui/ConfirmDialog, ../../ui/Field
 * Notes: Lowering a limit deletes nothing: only writes that would grow storage are refused until use drops below it.
 *        Clearing is audited by the server.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, getJson } from "../../api/http.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { Field } from "../../ui/Field.js";

export interface StorageLimits {
  /** Bytes. */
  readonly perUser: number;
  /** Bytes; null is unlimited. */
  readonly total: number | null;
}

interface Usage {
  readonly used: number;
  readonly users: readonly { readonly userId: string; readonly name: string; readonly used: number }[];
}

const KB = 1024;
const kb = (bytes: number): string => (bytes / KB).toFixed(bytes % KB === 0 ? 0 : 1);

interface Props {
  readonly purpose: string;
  readonly limits: StorageLimits;
  readonly onChange: (limits: StorageLimits) => void;
  /** A saved widget's id, for its usage; undefined while adding one. */
  readonly widgetId: string | undefined;
  readonly errors: Readonly<Record<string, string>>;
}

export function StorageSettings(props: Props): JSX.Element {
  const { t } = useTranslation();
  const [usage, setUsage] = useState<Usage | undefined>(undefined);
  const [clearing, setClearing] = useState<{ readonly userId?: string; readonly name?: string } | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const { widgetId } = props;
  const load = useCallback((): void => {
    if (widgetId !== undefined) {
      getJson<Usage>(`/api/admin/widgets/${widgetId}/storage`).then(setUsage, (caught: unknown) => { setError(errorText(caught)); });
    }
  }, [widgetId]);
  useEffect(load, [load]);
  const clear = async (): Promise<boolean> => {
    try {
      await deleteJson(`/api/admin/widgets/${widgetId ?? ""}/storage${clearing?.userId === undefined ? "" : `?user=${clearing.userId}`}`);
      setClearing(undefined);
      load();
      return true;
    } catch (caught: unknown) {
      setError(errorText(caught));
      return false;
    }
  };
  return (
    <fieldset className="choice storage-settings">
      <legend>{t("settings.widgetEditor.storage")}</legend>
      <p className="muted">{t("settings.widgetEditor.storagePurpose", { purpose: props.purpose })}</p>
      <div className="row">
        <Field id="storage-per-user" label={t("settings.widgetEditor.storagePerUser")} error={props.errors["storagePerUser"]}>
          {(control) => <input {...control} type="number" min={0} max={16 * KB} step={1} value={kb(props.limits.perUser)}
            onChange={(event) => { props.onChange({ ...props.limits, perUser: Math.max(0, Math.round(Number(event.target.value) * KB)) }); }} />}
        </Field>
        <Field id="storage-total" label={t("settings.widgetEditor.storageTotal")} optional help={t("settings.widgetEditor.storageTotalHelp")} error={props.errors["storageTotal"]}>
          {(control) => <input {...control} type="number" min={0} step={1} placeholder={t("settings.widgetEditor.unlimited")} value={props.limits.total === null ? "" : kb(props.limits.total)}
            onChange={(event) => { props.onChange({ ...props.limits, total: event.target.value === "" ? null : Math.max(0, Math.round(Number(event.target.value) * KB)) }); }} />}
        </Field>
      </div>
      <p className="muted">{t("settings.widgetEditor.storageLowering")}</p>
      {usage === undefined ? null : (
        <>
          <p>{t("settings.widgetEditor.storageUsed", { used: kb(usage.used), count: usage.users.length })}</p>
          {usage.users.length === 0 ? null : (
            <ul className="storage-users">
              {usage.users.map((user) => (
                <li key={user.userId} className="row">
                  <span>{t("settings.widgetEditor.storageUserLine", { name: user.name, used: kb(user.used) })}</span>
                  <button type="button" className="secondary small" onClick={() => { setError(undefined); setClearing({ userId: user.userId, name: user.name }); }}>
                    {t("settings.widgetEditor.storageClearUser", { name: user.name })}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {usage.users.length === 0 ? null : <button type="button" className="secondary" onClick={() => { setError(undefined); setClearing({}); }}>{t("settings.widgetEditor.storageClearAll")}</button>}
        </>
      )}
      {error === undefined || clearing !== undefined ? null : <p className="error" role="alert">{error}</p>}
      {clearing === undefined ? null : (
        <ConfirmDialog title={clearing.name === undefined ? t("settings.widgetEditor.storageClearAllTitle") : t("settings.widgetEditor.storageClearUserTitle", { name: clearing.name })}
          message={t("settings.widgetEditor.storageClearText")} confirmLabel={t("settings.widgetEditor.storageClearConfirm")} error={error}
          onCancel={() => { setClearing(undefined); setError(undefined); }} onConfirm={clear} />
      )}
    </fieldset>
  );
}
