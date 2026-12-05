/**
 * Purpose: One service entry in the widget editor: its name, kind, address and secret.
 * Responsibilities: Shape the secret part by what the service kind's manifest declares: an API key, a username and
 *                   password, a private address (whose origin becomes the entry's address), or nothing at all. Offer the
 *                   saved secrets of that type, then their base addresses as the entry's address (the secret decides
 *                   where it may go; the widget adds its own paths), or, for admins with Manage secrets, a
 *                   new one typed right here and saved with the widget. Warn when the secret would go unencrypted
 *                   beyond the local network, and note when it travels in the address (exposure). Test the entry and
 *                   remove it.
 * Public APIs: ServiceEntryEditor, NewSecret, EMPTY_NEW_SECRET, secretLabel, newSecretIssues
 * Dependencies: react, react-i18next, ../../ui/Field, ../../ui/PasswordInput, ../../ui/form-errors,
 *               ./widget-admin-types
 * Notes: Values never reach the browser after saving; a new secret's value lives only in this form until Save, which
 *        creates the secret (allowed only to send to this entry's address) before saving the widget. A new secret
 *        can't be tested until it's saved, since the test reads it from the store.
 */
import type { TFunction } from "i18next";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { FieldIssue } from "../../api/field-issues.js";
import { Field } from "../../ui/Field.js";
import type { FormErrors } from "../../ui/form-errors.js";
import { PasswordInput } from "../../ui/PasswordInput.js";
import { allowsAddress, exposureOf } from "./exposure.js";
import type { Manifest, SecretChoice, SecretSpec, ServiceEntry } from "./widget-admin-types.js";

/** A secret typed in the editor, not saved yet. Only the fields of the service's secret type are used. */
export interface NewSecret {
  readonly value: string;
  readonly username: string;
  readonly password: string;
  readonly address: string;
}

export const EMPTY_NEW_SECRET: NewSecret = { value: "", username: "", password: "", address: "" };

const NEW = "new";

function originOf(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

/** What the service calls its secret: the manifest's own label, or the type's usual name. */
export function secretLabel(spec: SecretSpec | undefined, t: TFunction): string {
  if (spec === undefined || spec.type === "none") {
    return t("settings.widgetEditor.secretTypes.key");
  }
  return spec.label ?? t(`settings.widgetEditor.secretTypes.${spec.type}`);
}

/** Required parts of a new secret left empty, at `base` (the entry's path), as the form shows them. */
export function newSecretIssues(spec: SecretSpec | undefined, secret: NewSecret, base: string): FieldIssue[] {
  const missing = (key: keyof NewSecret, path: string): FieldIssue[] => (secret[key].trim() === "" ? [{ path: `${base}.secret.${path}`, code: "required" } as const] : []);
  switch (spec?.type) {
    case "login":
      return [...missing("username", "username"), ...missing("password", "password")];
    case "address":
      return [...missing("address", "address"), ...(secret.address.trim() !== "" && originOf(secret.address.trim()) === undefined ? [{ path: `${base}.secret.address`, code: "invalid_url" } as const] : [])];
    default:
      return missing("value", "value");
  }
}

interface Props {
  readonly entry: ServiceEntry;
  /** 1-based, names an entry that has no name yet. */
  readonly position: number;
  readonly kinds: readonly string[];
  readonly manifest: Manifest | undefined;
  readonly secrets: readonly SecretChoice[];
  readonly canCreateSecrets: boolean;
  /** The secret being typed for this entry, if it's a new one. */
  readonly creating: NewSecret | undefined;
  readonly errors: FormErrors;
  /** The save request's path for one of this entry's fields. */
  readonly path: (key: string) => string;
  readonly testStatus: string | undefined;
  readonly onChange: (change: Partial<ServiceEntry>) => void;
  readonly onCreating: (next: NewSecret | undefined) => void;
  readonly onTest: () => void;
  readonly onRemove: () => void;
}

export function ServiceEntryEditor(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { entry } = props;
  const kind = props.manifest?.services[entry.kind];
  const spec = kind?.secret;
  const type = spec?.type ?? "key";
  const label = secretLabel(spec, t);
  const isAddress = type === "address";
  const isOpen = type === "none";
  // For a private address, what matters is the address the secret holds, as far as it's known (typed or chosen).
  const exposure = exposureOf(spec, isAddress && props.creating !== undefined && props.creating.address.trim() !== "" ? props.creating.address.trim() : entry.url);
  const choices = props.secrets.filter((candidate) => candidate.type === type);
  const chosen = props.secrets.find((candidate) => candidate.id === entry.secretId);
  // The entry's address is one of the chosen secret's listed addresses (a trailing slash aside).
  const bases = chosen?.allowedOrigins ?? [];
  const current = bases.find((base) => allowsAddress([base], entry.url)) ?? "";
  const mismatch = !isAddress && props.creating === undefined && chosen !== undefined && entry.url !== "" && !allowsAddress(bases, entry.url);
  const creating = props.creating;
  const setCreating = (change: Partial<NewSecret>): void => {
    const next = { ...(creating ?? EMPTY_NEW_SECRET), ...change };
    props.onCreating(next);
    if (isAddress && change.address !== undefined) {
      // A private address's own origin is the entry's address.
      props.onChange({ url: originOf(change.address.trim()) ?? "" });
    }
  };
  const choose = (value: string): void => {
    if (value === NEW) {
      props.onChange({ secretId: "", ...(isAddress ? { url: "" } : {}) });
      props.onCreating(EMPTY_NEW_SECRET);
      return;
    }
    props.onCreating(undefined);
    const picked = props.secrets.find((candidate) => candidate.id === value);
    const allowed = picked?.allowedOrigins ?? [];
    // The address is one of the secret's: kept if it already is, else its only one, else chosen next.
    const url = allowed.includes(entry.url) ? entry.url : allowed.length === 1 ? (allowed[0] ?? "") : "";
    props.onChange({ secretId: value, url });
  };
  const changeKind = (next: string): void => {
    const nextType = props.manifest?.services[next]?.secret.type ?? "key";
    if (nextType === type) {
      props.onChange({ kind: next });
      return;
    }
    // A different kind of secret: the chosen or typed one doesn't fit any more.
    props.onCreating(undefined);
    props.onChange({ kind: next, secretId: "", ...(nextType === "address" || isAddress ? { url: "" } : {}) });
  };
  const fieldId = (key: string): string => `service-${entry.id}-${key}`;
  const error = (key: string): string | undefined => props.errors.fields[props.path(key)];
  // The manifest says whether the widget builds its requests on a base address or reads the address as it is
  // (older packages: worked out from their actions' paths, as the server does).
  const kindActions = props.manifest?.actions.filter((action) => action.service === entry.kind) ?? [];
  const declared = props.manifest?.services[entry.kind]?.url;
  const fullAddress = declared === undefined ? kindActions.length > 0 && kindActions.every((action) => action.path === "") : declared === "full";
  const testable = kind !== undefined && (kind.testPath !== undefined || isAddress);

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
      {isOpen ? <p className="muted">{t("settings.widgetEditor.noSecretNeeded")}</p> : (
      <Field id={fieldId("secret")} label={label} required error={error("secretId")} {...(spec?.help === undefined || creating !== undefined ? {} : { help: spec.help })}>
        {(control) => (
          <select {...control} value={creating === undefined ? entry.secretId : NEW} onChange={(event) => { choose(event.target.value); }}>
            <option value="">{t("settings.widgetEditor.chooseSaved")}</option>
            {choices.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
            {props.canCreateSecrets ? <option value={NEW}>{t("settings.widgetEditor.enterNew")}</option> : null}
          </select>
        )}
      </Field>)}
      {isAddress ? null : (
        <Field id={fieldId("url")} label={t("settings.widgetEditor.address")} required error={error("url")}
          help={fullAddress ? t("settings.widgetEditor.addressIsFull") : t("settings.widgetEditor.addressIsBase")}>
          {(control) => (isOpen || creating !== undefined
            // No saved secret to restrict it: the address is typed (for a new secret, it becomes the secret's address).
            ? <input {...control} type="text" inputMode="url" placeholder={fullAddress ? "https://ha.lan:8123/api/calendars/calendar.family" : "http://sonarr.lan:8989"} value={entry.url} onChange={(event) => { props.onChange({ url: event.target.value }); }} />
            : (
              <select {...control} value={current} disabled={chosen === undefined} onChange={(event) => { props.onChange({ url: event.target.value }); }}>
                {chosen === undefined ? <option value="">{t("settings.widgetEditor.chooseSecretFirst", { label })}</option> : null}
                {chosen !== undefined && current === "" ? <option value="">{t("settings.widgetEditor.chooseAddress")}</option> : null}
                {bases.map((base) => <option key={base} value={base}>{base}</option>)}
              </select>
            ))}
        </Field>
      )}
      {creating === undefined ? null : (
        <div className="new-secret">
          {type === "key" ? (
            <Field id={fieldId("value")} label={t("settings.widgetEditor.newSecretField", { label })} required help={spec?.help} error={error("secret.value")}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={creating.value} onChange={(value) => { setCreating({ value }); }} />}
            </Field>
          ) : null}
          {type === "login" ? (
            <>
              <Field id={fieldId("username")} label={t("settings.widgetEditor.username")} required help={spec?.help} error={error("secret.username")}>
                {(control) => <input {...control} type="text" autoComplete="off" value={creating.username} onChange={(event) => { setCreating({ username: event.target.value }); }} />}
              </Field>
              <Field id={fieldId("password")} label={t("settings.widgetEditor.password")} required error={error("secret.password")}>
                {(control) => <PasswordInput control={control} autoComplete="new-password" value={creating.password} onChange={(password) => { setCreating({ password }); }} />}
              </Field>
            </>
          ) : null}
          {isAddress ? (
            <Field id={fieldId("address")} label={t("settings.widgetEditor.newSecretField", { label })} required help={spec?.help ?? t("settings.widgetEditor.privateAddressHelp")} error={error("secret.address")}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={creating.address} onChange={(address) => { setCreating({ address }); }} />}
            </Field>
          ) : null}
          <p className="muted">{isAddress ? t("settings.widgetEditor.newAddressNote") : originOf(entry.url) === undefined ? t("settings.widgetEditor.newSecretNoAddress") : t("settings.widgetEditor.newSecretNote", { origin: entry.url.replace(/\/+$/, "") })}</p>
        </div>
      )}
      {exposure.unencrypted ? <p className="warning" role="note"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.widgetEditor.unencryptedWarning")}</p> : null}
      {exposure.inAddress ? <p className="muted">{t("settings.widgetEditor.inAddressNote")}</p> : null}
      {type === "login" ? <p className="muted">{t("settings.widgetEditor.sharedLogin")}</p> : null}
      {mismatch ? <p className="error">{t("settings.widgetEditor.mismatch", { name: chosen.name, origins: bases.join(", ") })}</p> : null}
      {!isOpen && !props.canCreateSecrets && choices.length === 0 ? <p className="muted">{t("settings.widgetEditor.noSecretsOfType", { label })}</p> : null}
      <div className="row">
        <button type="button" className="secondary" disabled={!testable || entry.url === "" || (entry.secretId === "" && !isOpen) || creating !== undefined}
          title={creating === undefined ? undefined : t("settings.widgetEditor.testAfterSave")} onClick={props.onTest}>{t("settings.widgetEditor.test")}</button>
        <button type="button" className="secondary" onClick={props.onRemove}>{t("common.remove")}</button>
        {props.testStatus === undefined ? null : <span className="muted" role="status">{props.testStatus}</span>}
      </div>
    </div>
  );
}
