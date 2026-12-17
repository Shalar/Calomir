/**
 * Purpose: A widget's options: the Options step of adding a widget and the Options tab of editing one.
 * Responsibilities: Its title, whether it's shown (editing), its own settings (SettingField), and under More options its
 *                   room on Home, own-source limits, storage and shared storage.
 * Public APIs: WidgetOptions
 * Dependencies: react, react-i18next, ../../ui/Field, ./SettingField, ./LayoutSettings, ./OwnSourceSettings,
 *               ./StorageSettings, ./SharedStorageSettings, ./widget-editor-draft, ./widget-admin-types
 * Notes: More options starts folded when adding (the defaults suit most widgets) and open when editing (to see what's
 *        set). Storage usage and clearing need a saved widget.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "../../ui/Field.js";
import { LayoutSettings } from "./LayoutSettings.js";
import { OwnSourceSettings } from "./OwnSourceSettings.js";
import { SettingField } from "./SettingField.js";
import { SharedStorageSettings } from "./SharedStorageSettings.js";
import { StorageSettings } from "./StorageSettings.js";
import { perUserOf, type Draft } from "./widget-editor-draft.js";
import type { Manifest } from "./widget-admin-types.js";

interface Props {
  readonly manifest: Manifest;
  readonly draft: Draft;
  readonly onChange: (change: Partial<Draft>) => void;
  readonly errors: Readonly<Record<string, string>>;
  /** The saved widget (editing): its storage can be seen and cleared, and it can be hidden. */
  readonly widgetId?: string | undefined;
  /** Whether More options starts open. */
  readonly moreOpen: boolean;
}

export function WidgetOptions(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { manifest, draft, errors } = props;
  const fields = manifest.settings;
  return (
    <>
      <Field id="widget-title" label={t("settings.widgetEditor.title")} required error={errors["title"]}>
        {(control) => <input {...control} type="text" maxLength={128} value={draft.title} onChange={(event) => { props.onChange({ title: event.target.value }); }} />}
      </Field>
      {props.widgetId === undefined ? null : (
        <label className="inline"><input type="checkbox" checked={draft.enabled} onChange={(event) => { props.onChange({ enabled: event.target.checked }); }} /> {t("settings.widgetEditor.shown")}</label>
      )}
      {fields.map((field) => (field.type === "services" ? null : (
        <SettingField key={field.key} field={field} value={draft.values[field.key]} error={errors[`settings.${field.key}`]}
          onChange={(value) => { props.onChange({ values: { ...draft.values, [field.key]: value } }); }} />
      )))}
      <details className="more-options" open={props.moreOpen}>
        <summary>{t("settings.addWidget.moreOptions")}</summary>
        <LayoutSettings ui={manifest.ui} values={draft.values} choice={draft.layout} errors={errors} onChange={(layout) => { props.onChange({ layout }); }} />
        {draft.ownSources === undefined ? null : (
          <OwnSourceSettings kinds={(perUserOf(fields)?.kinds ?? []).map((kind) => manifest.services[kind]?.label ?? kind).join(", ")} manifestMax={perUserOf(fields)?.max ?? 0}
            limits={draft.ownSources} errors={errors} onChange={(ownSources) => { props.onChange({ ownSources }); }} />
        )}
        {draft.storage === undefined || manifest.storage === undefined ? null : (
          <StorageSettings purpose={manifest.storage.purpose} limits={draft.storage} widgetId={props.widgetId} errors={errors} onChange={(storage) => { props.onChange({ storage }); }} />
        )}
        {manifest.sharedStorage === undefined ? null : <SharedStorageSettings purpose={manifest.sharedStorage.purpose} size={manifest.sharedStorage.size} widgetId={props.widgetId} />}
      </details>
    </>
  );
}
