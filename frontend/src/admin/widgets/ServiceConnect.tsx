/**
 * Purpose: One service when adding a widget, asked in the order people think: where it is, then the key for it.
 * Responsibilities: Its kind (only when the widget takes several) and name; then, for a key or login, its address
 *                   (saved secrets' addresses suggested), and the saved secret that fits the service and allows that
 *                   address, chosen by itself (a choice only when several do); when none does, the new secret's fields
 *                   inline for that address (Test and save). A template's secret is chosen or entered first, and its
 *                   address comes from it. A service each person signs in to needs only its address. Warn when a secret
 *                   would go unencrypted beyond the local network, or travels in the address; show its test's result.
 * Public APIs: ServiceConnect
 * Dependencies: react, react-i18next, ../../ui/Field, ../../ui/form-errors, ./add-widget-steps, ./exposure,
 *               ./OAuthClientEditor, ./SecretForm, ./ServiceEntryEditor (secretLabel), ./widget-admin-types
 * Notes: Values never reach the browser: a saved secret is chosen by name. Adding a secret needs Manage secrets; without
 *        it, only saved ones can be used. The widget isn't saved yet, so an OAuth app is registered after adding it.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "../../ui/Field.js";
import type { FormErrors } from "../../ui/form-errors.js";
import { addressOf, savedAddresses, secretsFor } from "./add-widget-steps.js";
import { exposureOf } from "./exposure.js";
import { OAuthClientEditor } from "./OAuthClientEditor.js";
import { SecretFormFields, useSecretForm, type SavedSecret } from "./SecretForm.js";
import { secretLabel } from "./ServiceEntryEditor.js";
import { secretKindOf, urlTypeOf, type Manifest, type SecretChoice, type ServiceEntry, type ServiceKind } from "./widget-admin-types.js";

interface Props {
  readonly entry: ServiceEntry;
  /** 1-based, names an entry that has no name yet. */
  readonly position: number;
  readonly kinds: readonly string[];
  readonly manifest: Manifest;
  readonly secrets: readonly SecretChoice[];
  readonly canCreateSecrets: boolean;
  readonly errors: FormErrors;
  /** The create request's path for one of this entry's fields. */
  readonly path: (key: string) => string;
  readonly testStatus: string | undefined;
  /** Whether it may be removed (more entries than the widget needs). */
  readonly removable: boolean;
  readonly onChange: (change: Partial<ServiceEntry>) => void;
  readonly onSecretSaved: (choice: SecretChoice) => void;
  readonly onRemove: () => void;
}

/** A new secret's fields, inline under its service, with one button to test and save it. */
function InlineSecret(props: { readonly entryId: string; readonly kind: string; readonly service: ServiceKind; readonly manifest: Manifest; readonly name: string; readonly address?: string | undefined; readonly onSaved: (saved: SavedSecret) => void }): JSX.Element {
  const { t } = useTranslation();
  const label = secretLabel(props.service.secret, t);
  const form = useSecretForm({
    kinds: [secretKindOf(props.kind, props.service, props.manifest.title)], name: `${props.name.trim() === "" ? props.service.label : props.name.trim()} ${label}`,
    address: props.address, fixedAddress: props.address !== undefined,
  });
  const [busy, setBusy] = useState(false);
  return (
    <div className="inline-secret" role="group" aria-label={t("settings.addWidget.newSecret", { label })}>
      {form.errors.general === undefined ? null : <p className="error" role="alert">{form.errors.general}</p>}
      <SecretFormFields form={form} idPrefix={`secret-${props.entryId}`} />
      <div className="row">
        <button type="button" disabled={busy} onClick={() => {
          setBusy(true);
          void form.save().then((saved) => { setBusy(false); if (saved !== undefined) { props.onSaved(saved); } });
        }}>{t("settings.addWidget.testAndSave")}</button>
      </div>
    </div>
  );
}

export function ServiceConnect(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { entry } = props;
  const kind = props.manifest.services[entry.kind];
  const spec = kind?.secret;
  const label = secretLabel(spec, t);
  const isTemplate = spec?.type === "template";
  const address = addressOf(entry.url);
  // A key or login: the saved ones for this service that allow the address. A template: every saved one for it.
  const fitting = kind === undefined ? [] : secretsFor(props.secrets, entry.kind, kind, isTemplate ? undefined : address ?? "");
  const chosen = fitting.find((candidate) => candidate.id === entry.secretId);
  const [entering, setEntering] = useState(false);
  // An address with one saved secret for it takes that one; one that no longer fits is let go.
  useEffect(() => {
    if (kind === undefined || kind.userSignIn === true || isTemplate) {
      return;
    }
    const next = chosen?.id ?? fitting[0]?.id ?? "";
    if (next !== entry.secretId) {
      props.onChange({ secretId: next });
    }
  }, [address, fitting.map((candidate) => candidate.id).join(","), entry.kind]);
  const fieldId = (key: string): string => `connect-${entry.id}-${key}`;
  const error = (key: string): string | undefined => props.errors.fields[props.path(key)];
  const exposure = exposureOf(spec, entry.url);
  const saved = (result: SavedSecret): void => {
    props.onSecretSaved(result.choice);
    props.onChange({ secretId: result.choice.id, ...(isTemplate ? { url: result.address } : {}), choice: result.choice.choices?.[0] });
    setEntering(false);
  };
  const suggestions = kind === undefined ? [] : savedAddresses(props.secrets, entry.kind, kind);
  // A template's new secret is its address: the inline form, when shown, says what goes out how.
  const templateForm = isTemplate && (entering || (fitting.length === 0 && props.canCreateSecrets));
  const listId = fieldId("saved-addresses");

  return (
    <div className="service-entry" aria-label={t("settings.widgetEditor.service", { name: entry.name === "" ? String(props.position) : entry.name })}>
      <div className="row service-fields">
        <Field id={fieldId("name")} label={t("settings.addWidget.serviceName")} required error={error("name")}>
          {(control) => <input {...control} type="text" placeholder={t("settings.widgetEditor.serviceNamePlaceholder")} value={entry.name} onChange={(event) => { props.onChange({ name: event.target.value }); }} />}
        </Field>
        {props.kinds.length < 2 ? null : (
          <Field id={fieldId("kind")} label={t("settings.widgetEditor.kind")} error={error("kind")}>
            {(control) => (
              <select {...control} value={entry.kind} onChange={(event) => { setEntering(false); props.onChange({ kind: event.target.value, secretId: "", url: "", choice: undefined }); }}>
                {props.kinds.map((candidate) => <option key={candidate} value={candidate}>{props.manifest.services[candidate]?.label ?? candidate}</option>)}
              </select>
            )}
          </Field>
        )}
      </div>
      {kind === undefined ? null : isTemplate ? (
        <>
          {templateForm
            ? <InlineSecret entryId={entry.id} kind={entry.kind} service={kind} manifest={props.manifest} name={entry.name} onSaved={saved} />
            : (
              <Field id={fieldId("secret")} label={label} required error={error("secretId")} {...(spec.help === undefined ? {} : { help: spec.help })}>
                {(control) => (
                  <select {...control} value={chosen === undefined ? "" : entry.secretId} onChange={(event) => {
                    if (event.target.value === "new") {
                      setEntering(true);
                      return;
                    }
                    const picked = fitting.find((candidate) => candidate.id === event.target.value);
                    props.onChange({ secretId: event.target.value, url: picked?.allowedOrigins[0] ?? "", choice: picked?.choices?.[0] });
                  }}>
                    <option value="">{t("settings.widgetEditor.chooseSaved")}</option>
                    {fitting.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
                    {props.canCreateSecrets ? <option value="new">{t("settings.widgetEditor.enterNew")}</option> : null}
                  </select>
                )}
              </Field>
            )}
        </>
      ) : (
        <>
          <Field id={fieldId("url")} label={t("settings.addWidget.address", { service: kind.label })} required error={error("url")}
            help={kind.userSignIn === true ? t("settings.widgetEditor.addressIsBase") : urlTypeOf(kind) === "full" ? t("settings.addWidget.addressFullHelp") : t("settings.addWidget.addressBaseHelp")}>
            {(control) => <input {...control} type="text" inputMode="url" spellCheck={false} list={suggestions.length === 0 ? undefined : listId}
              placeholder={urlTypeOf(kind) === "full" ? "https://ha.lan:8123/api/calendars/calendar.family" : "http://sonarr.lan:8989"}
              value={entry.url} onChange={(event) => { props.onChange({ url: event.target.value }); }} />}
          </Field>
          {suggestions.length === 0 ? null : <datalist id={listId}>{suggestions.map((one) => <option key={one} value={one} />)}</datalist>}
          {kind.userSignIn === true ? (
            <>
              <p className="muted">{t("settings.widgetEditor.userSignInNote", { service: kind.label })}</p>
              {kind.signInFlow === "oauth" ? <OAuthClientEditor widgetId={undefined} entryId={entry.id} service={kind.label} /> : null}
            </>
          ) : address === undefined ? null : fitting.length === 1 && chosen !== undefined ? (
            <p className="muted" role="status">{t("settings.addWidget.usesSaved", { label, name: chosen.name })}</p>
          ) : fitting.length > 1 ? (
            <Field id={fieldId("secret")} label={t("settings.addWidget.whichSaved", { label })} required error={error("secretId")}>
              {(control) => (
                <select {...control} value={entry.secretId} onChange={(event) => { props.onChange({ secretId: event.target.value }); }}>
                  {fitting.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
                </select>
              )}
            </Field>
          ) : props.canCreateSecrets ? (
            <>
              <p className="muted">{t("settings.addWidget.noSavedFor", { label })}</p>
              <InlineSecret key={address} entryId={entry.id} kind={entry.kind} service={kind} manifest={props.manifest} name={entry.name} address={address} onSaved={saved} />
            </>
          ) : <p className="error">{t("settings.addWidget.noSavedNoRight", { label })}</p>}
          {error("secretId") === undefined || fitting.length > 1 ? null : <p className="error">{error("secretId")}</p>}
        </>
      )}
      {chosen?.choices === null || chosen?.choices === undefined ? null : (
        <Field id={fieldId("choice")} label={(spec?.type === "template" ? spec.fields.find((field) => field.list === true)?.label : undefined) ?? t("settings.widgetEditor.choice")} required error={error("choice")}>
          {(control) => (
            <select {...control} value={entry.choice ?? ""} onChange={(event) => { props.onChange({ choice: event.target.value }); }}>
              {chosen.choices?.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          )}
        </Field>
      )}
      {exposure.unencrypted && !templateForm ? <p className="warning" role="note"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.widgetEditor.unencryptedWarning")}</p> : null}
      {exposure.inAddress && !templateForm ? <p className="muted">{t("settings.widgetEditor.inAddressNote")}</p> : null}
      <div className="row">
        {props.removable ? <button type="button" className="secondary" onClick={props.onRemove}>{t("common.remove")}</button> : null}
        {props.testStatus === undefined ? null : <span className="muted" role="status">{props.testStatus}</span>}
      </div>
    </div>
  );
}
