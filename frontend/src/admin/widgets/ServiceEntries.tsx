/**
 * Purpose: A widget's services, as one fieldset: the Connect step of adding a widget and the Connect tab of editing one.
 * Responsibilities: One ServiceConnect per entry (its saved secret or a new one, and the secret's address), removing
 *                   entries above the widget's minimum, and adding more up to its maximum (named after their kind).
 * Public APIs: ServiceEntries
 * Dependencies: react, react-i18next, ../../ui/form-errors, ./ServiceConnect, ./widget-admin-types
 * Notes: Adding tests every service on Next; editing tests one at a time (onTest), as an existing widget's services can
 *        be checked without saving.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { FormErrors } from "../../ui/form-errors.js";
import { ServiceConnect } from "./ServiceConnect.js";
import type { Manifest, SecretChoice, ServiceEntry, SettingField } from "./widget-admin-types.js";

interface Props {
  readonly field: Extract<SettingField, { readonly type: "services" }>;
  readonly manifest: Manifest;
  readonly services: readonly ServiceEntry[];
  readonly secrets: readonly SecretChoice[];
  readonly canCreateSecrets: boolean;
  readonly errors: FormErrors;
  /** Each entry's latest test result, by entry id. */
  readonly tests: Readonly<Record<string, string>>;
  /** The saved widget (editing), for its OAuth apps. */
  readonly widgetId?: string | undefined;
  /** Editing: each saved entry's address and how many people are signed in to it, by entry id. */
  readonly saved?: { readonly urls: Readonly<Record<string, string>>; readonly signIns: Readonly<Record<string, number>> } | undefined;
  /** Tests one entry (editing); without it, there's no Test button. */
  readonly onTest?: ((entry: ServiceEntry) => void) | undefined;
  readonly onChange: (update: (services: readonly ServiceEntry[]) => ServiceEntry[]) => void;
  /** An entry changed: its old test result no longer says anything. */
  readonly onEntryChanged: (id: string) => void;
  readonly onSecretSaved: (choice: SecretChoice) => void;
}

/** A new service entry of a kind, named after it. */
export function newEntry(manifest: Manifest, kind: string): ServiceEntry {
  return { id: crypto.randomUUID(), name: manifest.services[kind]?.label ?? kind, kind, url: "", secretId: "" };
}

export function ServiceEntries(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { field } = props;
  return (
    <fieldset className="choice service-entries">
      <legend>{field.label}</legend>
      {props.services.map((entry, index) => (
        <ServiceConnect key={entry.id} entry={entry} position={index + 1} kinds={field.kinds} manifest={props.manifest} secrets={props.secrets}
          canCreateSecrets={props.canCreateSecrets} errors={props.errors} path={(key) => `settings.${field.key}.${String(index)}.${key}`} testStatus={props.tests[entry.id]}
          removable={props.services.length > field.min} widgetId={props.widgetId}
          savedUrl={props.saved?.urls[entry.id]} signedInCount={props.saved?.signIns[entry.id] ?? 0}
          onTest={props.onTest === undefined ? undefined : (): void => { props.onTest?.(entry); }}
          onChange={(change) => { props.onChange((current) => current.map((one) => (one.id === entry.id ? { ...one, ...change } : one))); props.onEntryChanged(entry.id); }}
          onSecretSaved={props.onSecretSaved}
          onRemove={() => { props.onChange((current) => current.filter((one) => one.id !== entry.id)); }} />
      ))}
      {props.services.length < field.max ? (
        <button type="button" className="secondary" onClick={() => { props.onChange((current) => [...current, newEntry(props.manifest, field.kinds[0] ?? "")]); }}>
          {props.services.length === 0 ? t("settings.widgetEditor.addService") : t("settings.addWidget.addService")}
        </button>
      ) : null}
    </fieldset>
  );
}
