/**
 * Purpose: One service entry in the widget editor: its name, kind, secret and address.
 * Responsibilities: Offer the saved secrets that fit the kind's pair (its service and secret type), then the entry's
 *                   address from the chosen secret (a key or login: one of its listed base addresses; a template: its
 *                   own origin) and, for a template with a list, which value of the list this entry uses. For admins
 *                   with Manage secrets, "Enter a new one…" asks the editor to open the New secret dialog. Warn when the
 *                   secret would go unencrypted beyond the local network, and note when it travels in the address
 *                   (exposure). Test the entry and remove it.
 * Public APIs: ServiceEntryEditor, secretLabel
 * Dependencies: react, react-i18next, ../../ui/Field, ./exposure, ./widget-admin-types
 * Notes: Values never reach the browser: a secret is chosen by name. New secrets are made (and tested) in the New
 *        secret dialog, which hands the saved one back to be chosen here.
 */
import type { TFunction } from "i18next";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { OAuthClientEditor } from "./OAuthClientEditor.js";
import { Field } from "../../ui/Field.js";
import type { FormErrors } from "../../ui/form-errors.js";
import { allowsAddress, exposureOf } from "./exposure.js";
import { fitsKind, urlTypeOf, type Manifest, type SecretChoice, type SecretSpec, type ServiceEntry } from "./widget-admin-types.js";

const NEW = "new";

/** What the service calls its secret: the manifest's own label, or the type's usual name. */
export function secretLabel(spec: SecretSpec | undefined, t: TFunction): string {
  return spec?.label ?? t(`settings.widgetEditor.secretTypes.${spec?.type ?? "key"}`);
}

interface Props {
  readonly entry: ServiceEntry;
  /** The saved widget, if it is (an OAuth app is registered for a saved service). */
  readonly widgetId?: string | undefined;
  /** 1-based, names an entry that has no name yet. */
  readonly position: number;
  readonly kinds: readonly string[];
  readonly manifest: Manifest | undefined;
  readonly secrets: readonly SecretChoice[];
  readonly canCreateSecrets: boolean;
  readonly errors: FormErrors;
  /** The save request's path for one of this entry's fields. */
  readonly path: (key: string) => string;
  readonly testStatus: string | undefined;
  readonly onChange: (change: Partial<ServiceEntry>) => void;
  /** "Enter a new one…": the editor opens the New secret dialog for this entry. */
  readonly onNewSecret: () => void;
  readonly onTest: () => void;
  readonly onRemove: () => void;
}

export function ServiceEntryEditor(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { entry } = props;
  const kind = props.manifest?.services[entry.kind];
  const spec = kind?.secret;
  const label = secretLabel(spec, t);
  const isTemplate = spec?.type === "template";
  const choices = kind === undefined ? [] : props.secrets.filter((candidate) => fitsKind(candidate, entry.kind, kind));
  const chosen = choices.find((candidate) => candidate.id === entry.secretId);
  // A key or login's address is one of the chosen secret's listed addresses; a template's is its own origin.
  const bases = chosen?.allowedOrigins ?? [];
  const current = bases.find((base) => allowsAddress([base], entry.url)) ?? "";
  const mismatch = !isTemplate && chosen !== undefined && entry.url !== "" && !allowsAddress(bases, entry.url);
  const exposure = exposureOf(spec, entry.url);
  const choose = (value: string): void => {
    if (value === NEW) {
      props.onNewSecret();
      return;
    }
    const picked = props.secrets.find((candidate) => candidate.id === value);
    const allowed = picked?.allowedOrigins ?? [];
    // The address is one of the secret's: kept if it already is, else its only one, else chosen next.
    const url = allowed.includes(entry.url) ? entry.url : allowed.length === 1 ? (allowed[0] ?? "") : "";
    const list = picked?.choices ?? null;
    props.onChange({ secretId: value, url, choice: list === null ? undefined : list.includes(entry.choice ?? "") ? entry.choice : list[0] });
  };
  const changeKind = (next: string): void => {
    const nextKind = props.manifest?.services[next];
    const still = chosen !== undefined && nextKind !== undefined && fitsKind(chosen, next, nextKind);
    // A different pair: the chosen secret doesn't fit any more.
    props.onChange(still ? { kind: next } : { kind: next, secretId: "", url: "", choice: undefined });
  };
  const fieldId = (key: string): string => `service-${entry.id}-${key}`;
  const error = (key: string): string | undefined => props.errors.fields[props.path(key)];
  const fullAddress = kind !== undefined && urlTypeOf(kind) === "full";

  return (
    <div className="service-entry" aria-label={t("settings.widgetEditor.service", { name: entry.name === "" ? String(props.position) : entry.name })}>
      <div className="row service-fields">
        <Field id={fieldId("name")} label={t("settings.widgetEditor.serviceName")} hideLabel required error={error("name")}>
          {(control) => <input {...control} type="text" placeholder={t("settings.widgetEditor.serviceNamePlaceholder")} value={entry.name} onChange={(event) => { props.onChange({ name: event.target.value }); }} />}
        </Field>
        <Field id={fieldId("kind")} label={t("settings.widgetEditor.kind")} hideLabel error={error("kind")}>
          {(control) => (
            <select {...control} value={entry.kind} onChange={(event) => { changeKind(event.target.value); }}>
              {props.kinds.map((candidate) => <option key={candidate} value={candidate}>{props.manifest?.services[candidate]?.label ?? candidate}</option>)}
            </select>
          )}
        </Field>
      </div>
      {kind?.userSignIn === true ? (
        <>
          <Field id={fieldId("url")} label={t("settings.widgetEditor.address")} required error={error("url")} help={t("settings.widgetEditor.addressIsBase")}>
            {(control) => <input {...control} type="url" placeholder="https://" value={entry.url} onChange={(event) => { props.onChange({ url: event.target.value.trim() }); }} />}
          </Field>
          <p className="muted">{t("settings.widgetEditor.userSignInNote", { service: kind.label })}</p>
          {kind.signInFlow === "oauth" ? <OAuthClientEditor widgetId={props.widgetId} entryId={entry.id} service={kind.label} /> : null}
        </>
      ) : <>
      <Field id={fieldId("secret")} label={label} required error={error("secretId")} {...(spec?.help === undefined ? {} : { help: spec.help })}>
        {(control) => (
          <select {...control} value={chosen === undefined ? "" : entry.secretId} onChange={(event) => { choose(event.target.value); }}>
            <option value="">{t("settings.widgetEditor.chooseSaved")}</option>
            {choices.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
            {props.canCreateSecrets ? <option value={NEW}>{t("settings.widgetEditor.enterNew")}</option> : null}
          </select>
        )}
      </Field>
      {isTemplate ? null : (
        <Field id={fieldId("url")} label={t("settings.widgetEditor.address")} required error={error("url")}
          help={fullAddress ? t("settings.widgetEditor.addressIsFull") : t("settings.widgetEditor.addressIsBase")}>
          {(control) => (
            <select {...control} value={current} disabled={chosen === undefined} onChange={(event) => { props.onChange({ url: event.target.value }); }}>
              {chosen === undefined ? <option value="">{t("settings.widgetEditor.chooseSecretFirst", { label })}</option> : null}
              {chosen !== undefined && current === "" ? <option value="">{t("settings.widgetEditor.chooseAddress")}</option> : null}
              {bases.map((base) => <option key={base} value={base}>{base}</option>)}
            </select>
          )}
        </Field>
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
      {exposure.unencrypted ? <p className="warning" role="note"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.widgetEditor.unencryptedWarning")}</p> : null}
      {exposure.inAddress ? <p className="muted">{t("settings.widgetEditor.inAddressNote")}</p> : null}
      {spec?.type === "login" ? <p className="muted">{t("settings.widgetEditor.sharedLogin")}</p> : null}
      {mismatch ? <p className="error">{t("settings.widgetEditor.mismatch", { name: chosen.name, origins: bases.join(", ") })}</p> : null}
      {!props.canCreateSecrets && choices.length === 0 ? <p className="muted">{t("settings.widgetEditor.noSecretsOfType", { label })}</p> : null}
      </>}
      <div className="row">
        <button type="button" className="secondary" disabled={kind === undefined || entry.url === "" || (chosen === undefined && kind.userSignIn !== true)} onClick={props.onTest}>{t("settings.widgetEditor.test")}</button>
        <button type="button" className="secondary" onClick={props.onRemove}>{t("common.remove")}</button>
        {props.testStatus === undefined ? null : <span className="muted" role="status">{props.testStatus}</span>}
      </div>
    </div>
  );
}
