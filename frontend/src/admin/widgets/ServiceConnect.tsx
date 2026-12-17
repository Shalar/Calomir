/**
 * Purpose: One service when adding a widget: its saved secret (or a new one), whose address it uses.
 * Responsibilities: Its kind (only when the widget takes several) and name; then the saved secrets of its pair, the
 *                   first chosen to start with, and "Enter a new one…": a chosen one's address is used (a choice when it
 *                   lists several); a new one's fields, its address among them, show inline (Test and save), and it's
 *                   chosen once saved. With nothing saved, the new one's fields show straight away. A template's
 *                   address comes from its secret. A service each person signs in to needs only its address. Warn when
 *                   a secret would go unencrypted beyond the local network, or travels in the address; show its test's
 *                   result.
 * Public APIs: ServiceConnect, secretLabel
 * Dependencies: react, react-i18next, ../../ui/Field, ../../ui/form-errors, ./add-widget-steps, ./exposure,
 *               ./OAuthClientEditor, ./SecretForm, ./widget-admin-types
 * Notes: Values never reach the browser: a saved secret is chosen by name. Adding a secret needs Manage secrets; without
 *        it, only saved ones can be used. An OAuth app is registered for a saved widget (editing). An existing
 *        service whose address its secret no longer lists says so, and offers the secret's addresses.
 */
import type { TFunction } from "i18next";
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "../../ui/Field.js";
import type { FormErrors } from "../../ui/form-errors.js";
import { addressOf, secretsFor } from "./add-widget-steps.js";
import { allowsAddress, exposureOf } from "./exposure.js";
import { OAuthClientEditor } from "./OAuthClientEditor.js";
import { SecretFormFields, useSecretForm, type SavedSecret } from "./SecretForm.js";
import { secretKindOf, urlTypeOf, type Manifest, type SecretChoice, type SecretSpec, type ServiceEntry, type ServiceKind } from "./widget-admin-types.js";

/** What the service calls its secret: the manifest's own label, or the type's usual name. */
export function secretLabel(spec: SecretSpec | undefined, t: TFunction): string {
  return spec?.label ?? t(`settings.widgetEditor.secretTypes.${spec?.type ?? "key"}`);
}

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
  /** The saved widget (editing), for its OAuth apps. */
  readonly widgetId?: string | undefined;
  /** Editing: the entry's saved address, and how many people are signed in to it (a service they sign in to). */
  readonly savedUrl?: string | undefined;
  readonly signedInCount?: number;
  /** Tests this entry (editing); without it, there's no Test button. */
  readonly onTest?: (() => void) | undefined;
  readonly onChange: (change: Partial<ServiceEntry>) => void;
  readonly onSecretSaved: (choice: SecretChoice) => void;
  readonly onRemove: () => void;
}

const NEW = "new";

/** A new secret's fields, inline under its service (its address among them), with one button to test and save it. */
function InlineSecret(props: { readonly entryId: string; readonly kind: string; readonly service: ServiceKind; readonly manifest: Manifest; readonly name: string; readonly onSaved: (saved: SavedSecret) => void }): JSX.Element {
  const { t } = useTranslation();
  const label = secretLabel(props.service.secret, t);
  const form = useSecretForm({
    kinds: [secretKindOf(props.kind, props.service, props.manifest.title)], name: `${props.name.trim() === "" ? props.service.label : props.name.trim()} ${label}`,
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
  const personal = kind?.userSignIn === true;
  // The saved secrets of this service's pair: one of them, or a new one.
  const fitting = kind === undefined ? [] : secretsFor(props.secrets, entry.kind, kind);
  const chosen = fitting.find((candidate) => candidate.id === entry.secretId);
  const [entering, setEntering] = useState(false);
  const newForm = !personal && props.canCreateSecrets && (entering || fitting.length === 0);
  /** A saved secret chosen: its address too (the one already chosen if it lists it, else its first). */
  const choose = (id: string): void => {
    const picked = fitting.find((candidate) => candidate.id === id);
    const bases = picked?.allowedOrigins ?? [];
    const url = bases.find((base) => allowsAddress([base], entry.url)) ?? bases[0] ?? "";
    const list = picked?.choices ?? null;
    props.onChange({ secretId: id, url, choice: list === null ? undefined : list.includes(entry.choice ?? "") ? entry.choice : list[0] });
  };
  // With saved secrets and none chosen, the first is chosen (and one that no longer fits is let go).
  useEffect(() => {
    if (kind === undefined || personal || entering) {
      return;
    }
    const first = fitting[0];
    if (chosen === undefined && first !== undefined) {
      choose(first.id);
    } else if (chosen === undefined && entry.secretId !== "") {
      props.onChange({ secretId: "", url: "" });
    }
  }, [fitting.map((candidate) => candidate.id).join(","), entry.kind, entering]);
  const fieldId = (key: string): string => `connect-${entry.id}-${key}`;
  const error = (key: string): string | undefined => props.errors.fields[props.path(key)];
  const exposure = exposureOf(spec, entry.url);
  const saved = (result: SavedSecret): void => {
    props.onSecretSaved(result.choice);
    props.onChange({ secretId: result.choice.id, url: result.address, choice: result.choice.choices?.[0] });
    setEntering(false);
  };
  const bases = chosen?.allowedOrigins ?? [];
  // Whether the entry's address is one its secret lists (an existing widget's secret can have changed since).
  const current = bases.find((base) => allowsAddress([base], entry.url));
  const listed = current !== undefined;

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
      {kind === undefined ? null : personal ? (
        <>
          <Field id={fieldId("url")} label={t("settings.addWidget.address", { service: kind.label })} required error={error("url")} help={t("settings.widgetEditor.addressIsBase")}>
            {(control) => <input {...control} type="text" inputMode="url" spellCheck={false} placeholder="https://" value={entry.url} onChange={(event) => { props.onChange({ url: event.target.value }); }} />}
          </Field>
          <p className="muted">{t("settings.widgetEditor.userSignInNote", { service: kind.label })}</p>
          {/* People's sign-ins don't follow a service to a new address: saying how many sign in again, before saving. */}
          {props.savedUrl === undefined || (props.signedInCount ?? 0) === 0 || (addressOf(entry.url) ?? entry.url) === (addressOf(props.savedUrl) ?? props.savedUrl) ? null : (
            <p className="warning" role="note">{t("settings.widgetEditor.signInsMove", { count: props.signedInCount ?? 0, service: kind.label })}</p>
          )}
          {kind.signInFlow === "oauth" ? <OAuthClientEditor widgetId={props.widgetId} entryId={entry.id} service={kind.label} /> : null}
        </>
      ) : (
        <>
          {fitting.length === 0 ? null : (
            <Field id={fieldId("secret")} label={label} required error={error("secretId")} {...(spec?.help === undefined ? {} : { help: spec.help })}>
              {(control) => (
                <select {...control} value={newForm ? NEW : entry.secretId} onChange={(event) => {
                  if (event.target.value === NEW) {
                    setEntering(true);
                    props.onChange({ secretId: "", url: "", choice: undefined });
                  } else {
                    setEntering(false);
                    choose(event.target.value);
                  }
                }}>
                  {fitting.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
                  {props.canCreateSecrets ? <option value={NEW}>{t("settings.widgetEditor.enterNew")}</option> : null}
                </select>
              )}
            </Field>
          )}
          {newForm ? (
            <>
              {fitting.length === 0 ? <p className="muted">{t("settings.addWidget.noSaved", { label })}</p> : null}
              {/* Keyed by kind: another kind is another pair, with a form of its own. */}
              <InlineSecret key={entry.kind} entryId={entry.id} kind={entry.kind} service={kind} manifest={props.manifest} name={entry.name} onSaved={saved} />
            </>
          ) : fitting.length === 0 ? <p className="error">{t("settings.widgetEditor.noSecretsOfType", { label })}</p> : null}
          {newForm || chosen === undefined || isTemplate ? null : bases.length > 1 || !listed ? (
            <>
              {listed ? null : <p className="error">{t("settings.widgetEditor.mismatch", { name: chosen.name, origins: bases.join(", ") })}</p>}
              <Field id={fieldId("url")} label={t("settings.widgetEditor.address")} required error={error("url")} help={urlTypeOf(kind) === "full" ? t("settings.widgetEditor.addressIsFull") : t("settings.widgetEditor.addressIsBase")}>
                {(control) => (
                  <select {...control} value={current ?? ""} onChange={(event) => { props.onChange({ url: event.target.value }); }}>
                    {listed ? null : <option value="">{t("settings.widgetEditor.chooseAddress")}</option>}
                    {bases.map((base) => <option key={base} value={base}>{base}</option>)}
                  </select>
                )}
              </Field>
            </>
          ) : <p className="muted">{t("settings.addWidget.usesAddress", { address: entry.url })}</p>}
          {newForm || error("secretId") === undefined || fitting.length > 0 ? null : <p className="error">{error("secretId")}</p>}
        </>
      )}
      {chosen?.choices === null || chosen?.choices === undefined || newForm ? null : (
        <Field id={fieldId("choice")} label={(spec?.type === "template" ? spec.fields.find((field) => field.list === true)?.label : undefined) ?? t("settings.widgetEditor.choice")} required error={error("choice")}>
          {(control) => (
            <select {...control} value={entry.choice ?? ""} onChange={(event) => { props.onChange({ choice: event.target.value }); }}>
              {chosen.choices?.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          )}
        </Field>
      )}
      {/* A new secret's form says these about what's typed into it. */}
      {exposure.unencrypted && !newForm ? <p className="warning" role="note"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.widgetEditor.unencryptedWarning")}</p> : null}
      {exposure.inAddress && !newForm ? <p className="muted">{t("settings.widgetEditor.inAddressNote")}</p> : null}
      <div className="row">
        {props.onTest === undefined ? null : (
          <button type="button" className="secondary" disabled={kind === undefined || newForm || entry.url === "" || (chosen === undefined && !personal)} onClick={props.onTest}>{t("settings.widgetEditor.test")}</button>
        )}
        {props.removable ? <button type="button" className="secondary" onClick={props.onRemove}>{t("common.remove")}</button> : null}
        {props.testStatus === undefined ? null : <span className="muted" role="status">{props.testStatus}</span>}
      </div>
    </div>
  );
}
