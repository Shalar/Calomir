/**
 * Purpose: The one dialog for adding a secret: from Settings → Widgets → Secrets, and over the widget editor when a
 *          service's "Enter a new one…" is chosen.
 * Responsibilities: Choose what it's for (a pair of service and secret type that installed widgets take, in plain
 *                   words; fixed when opened for a service), name it, enter its credential (a key, a username and
 *                   password, or a template: an address with {1}, {2}… tags and a value for each field, a list field
 *                   one value per line) and, for a key or login, the service's address. Test it; Save is possible only
 *                   after a test passes, and any change asks for a new test. Give the saved secret to the opener.
 * Public APIs: NewSecretDialog, SavedSecret
 * Dependencies: react, react-i18next, ../../api/http, ../../ui (Dialog, Field, PasswordInput, form-errors),
 *               ./exposure, ./widget-admin-types
 * Notes: The server checks the test too (POST /api/admin/secrets/test gives a token for exactly what was tested), so
 *        this only spares a refused save. Values live in this form only until saved; nothing reads them back.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { postJson } from "../../api/http.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import { PasswordInput } from "../../ui/PasswordInput.js";
import { exposureOf } from "./exposure.js";
import type { SecretChoice, SecretKind } from "./widget-admin-types.js";

/** A secret just saved, as the widget editor needs it: its choice entry and the address it was tested at. */
export interface SavedSecret {
  readonly choice: SecretChoice;
  /** The address it was tested at (a key or login), or its own origin (a template). */
  readonly address: string;
}

interface Props {
  /** The pairs to choose from; one means it's fixed (opened for a service). */
  readonly kinds: readonly SecretKind[];
  /** A starting name, e.g. the service entry's. */
  readonly name?: string;
  /** A starting address, e.g. the service entry's. */
  readonly address?: string;
  readonly onSaved: (saved: SavedSecret) => void;
  readonly onCancel: () => void;
}

interface Values {
  readonly name: string;
  readonly address: string;
  readonly value: string;
  readonly username: string;
  readonly password: string;
  /** A template's field values: one per field (a list field: one value per line). */
  readonly fields: readonly string[];
}

const keyOf = (kind: SecretKind): string => `${kind.service}|${kind.type}|${kind.secret.type === "template" ? String(kind.secret.fields.length) : ""}`;

export function NewSecretDialog(props: Props): JSX.Element {
  const { t } = useTranslation();
  const [kindKey, setKindKey] = useState(props.kinds.length === 1 && props.kinds[0] !== undefined ? keyOf(props.kinds[0]) : "");
  const kind = props.kinds.find((candidate) => keyOf(candidate) === kindKey);
  const typeLabel = (candidate: SecretKind): string => candidate.secret.label ?? t(`settings.widgetEditor.secretTypes.${candidate.type}`);
  /** A name to start from: "Sonarr API key", or a plain address's service ("Calendar feed (ICS)"). */
  const defaultName = (candidate: SecretKind | undefined): string => (candidate === undefined ? ""
    : candidate.secret.type === "template" && candidate.secret.fields.length === 0 ? candidate.label : `${candidate.label} ${typeLabel(candidate)}`);
  const [values, setValues] = useState<Values>({ name: props.name ?? defaultName(kind), address: props.address ?? "", value: "", username: "", password: "", fields: [] });
  // Until the name is typed in, it follows the kind chosen.
  const [nameTouched, setNameTouched] = useState(props.name !== undefined);
  const [token, setToken] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const set = (change: Partial<Values>): void => {
    setValues((current) => ({ ...current, ...change }));
    // Anything changed must be tested again.
    setToken(undefined);
    setStatus(undefined);
  };
  const template = kind?.secret.type === "template" ? kind.secret : undefined;
  const credential = (): Record<string, unknown> | undefined => {
    switch (kind?.type) {
      case "key":
        return { type: "key", value: values.value };
      case "login":
        return { type: "login", username: values.username, password: values.password };
      case "template":
        return {
          type: "template", address: values.address.trim(),
          values: (template?.fields ?? []).map((field, index) => {
            const text = values.fields[index] ?? "";
            return field.list === true ? text.split("\n").map((line) => line.trim()).filter((line) => line !== "") : text;
          }),
        };
      default:
        return undefined;
    }
  };
  const address = kind?.type === "template" ? "" : values.address.trim().replace(/\/+$/, "");
  const spec: FormSpec = {
    name: { required: t("settings.secrets.nameRequired"), duplicate: t("settings.secrets.nameTaken") },
    service: { invalid: t("settings.newSecret.kindRequired") },
    address: { required: t("settings.widgetEditor.addressRequired"), invalid_url: t("settings.widgetEditor.addressFormat") },
    "credential.value": { required: t("settings.widgetEditor.secretValueRequired"), too_small: t("settings.widgetEditor.secretValueRequired"), invalid: t("settings.widgetEditor.secretCharacters"), invalid_format: t("settings.widgetEditor.secretCharacters") },
    "credential.username": { required: t("settings.widgetEditor.usernameRequired"), too_small: t("settings.widgetEditor.usernameRequired"), invalid: t("settings.widgetEditor.usernameCharacters"), invalid_format: t("settings.widgetEditor.usernameCharacters") },
    "credential.password": { required: t("settings.widgetEditor.passwordRequired"), too_small: t("settings.widgetEditor.passwordRequired"), invalid: t("settings.widgetEditor.secretCharacters"), invalid_format: t("settings.widgetEditor.secretCharacters") },
    "credential.address": { invalid_url: t("settings.newSecret.templateFormat"), invalid_format: t("settings.newSecret.templateFormat"), invalid: t("settings.newSecret.templateFormat") },
    "credential.values.*": { too_small: t("settings.newSecret.fieldRequired"), invalid_format: t("settings.newSecret.fieldInvalid"), invalid: t("settings.newSecret.fieldInvalid") },
    "credential.values.*.*": { too_small: t("settings.newSecret.fieldRequired"), invalid_format: t("settings.newSecret.fieldInvalid"), invalid: t("settings.newSecret.fieldInvalid") },
    "credential.values": { invalid: t("settings.newSecret.fieldInvalid") },
    allowedOrigins: { too_small: t("settings.secrets.originsRequired") },
    test: { invalid: t("settings.newSecret.testAgain") },
  };
  const runTest = async (): Promise<void> => {
    const sent = credential();
    if (kind === undefined || sent === undefined) {
      setErrors({ ...NO_ERRORS, fields: { service: t("settings.newSecret.kindRequired") }, first: "service" });
      return;
    }
    setErrors(NO_ERRORS);
    setStatus(t("settings.widgetEditor.testing"));
    try {
      const passed = await postJson<{ token: string }>("/api/admin/secrets/test", { service: kind.service, address, credential: sent });
      setToken(passed.token);
      setStatus(t("settings.newSecret.passed"));
    } catch (caught: unknown) {
      setToken(undefined);
      setStatus(undefined);
      setErrors(formErrorsFrom(caught, spec));
    }
  };
  const save = async (): Promise<void> => {
    const sent = credential();
    if (kind === undefined || sent === undefined || token === undefined) {
      await runTest();
      return;
    }
    if (values.name.trim() === "") {
      setErrors({ ...NO_ERRORS, fields: { name: t("settings.secrets.nameRequired") }, first: "name" });
      return;
    }
    try {
      const made = await postJson<{ id: string }>("/api/admin/secrets", {
        name: values.name.trim(), service: kind.service, credential: sent, ...(kind.type === "template" ? {} : { allowedOrigins: [address] }), test: { token, address },
      });
      const origin = kind.type === "template" ? originOf(values.address.trim()) : address;
      const list = template?.fields.findIndex((field) => field.list === true) ?? -1;
      const choices = list < 0 ? null : (((sent["values"] as unknown[])[list] as string[] | undefined) ?? []);
      props.onSaved({ choice: { id: made.id, name: values.name.trim(), type: kind.type, service: kind.service, allowedOrigins: [origin], choices }, address: origin });
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, spec));
    }
  };
  const fieldError = (path: string): string | undefined => errors.fields[path];
  const exposure = exposureOf(kind?.secret, values.address);
  const fullAddress = kind?.url === "full";

  return (
    <Dialog title={t("settings.newSecret.title")} className="secret-dialog" error={errors.general} failure={errors === NO_ERRORS ? undefined : errors}
      onCancel={props.onCancel} onSubmit={() => { void (token === undefined ? runTest() : save()); }}
      actions={<>
        {/* Test is the step to take until it passes; then Save is. Enter does whichever is next. */}
        <button type={token === undefined ? "submit" : "button"} className={token === undefined ? undefined : "secondary"} onClick={token === undefined ? undefined : (): void => { void runTest(); }}>{t("settings.widgetEditor.test")}</button>
        <button type={token === undefined ? "button" : "submit"} className={token === undefined ? "secondary" : undefined} disabled={token === undefined} title={token === undefined ? t("settings.newSecret.testFirst") : undefined}>{t("common.save")}</button>
        <button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button>
      </>}>
      <p className="muted">{t("settings.newSecret.intro")}</p>
      {props.kinds.length === 1 && kind !== undefined ? <p><strong>{t("settings.newSecret.kindLine", { service: kind.label, type: typeLabel(kind) })}</strong></p> : (
        <Field id="new-secret-kind" label={t("settings.newSecret.kind")} required error={fieldError("service")}
          help={kind === undefined ? (props.kinds.length === 0 ? t("settings.newSecret.noKinds") : undefined) : t("settings.newSecret.usedBy", { widgets: kind.widgets.join(", ") })}>
          {(control) => (
            <select {...control} value={kindKey} onChange={(event) => {
              const next = props.kinds.find((candidate) => keyOf(candidate) === event.target.value);
              setKindKey(event.target.value);
              set({ fields: [], ...(nameTouched ? {} : { name: defaultName(next) }) });
            }}>
              <option value="">{t("settings.newSecret.chooseKind")}</option>
              {props.kinds.map((candidate) => <option key={keyOf(candidate)} value={keyOf(candidate)}>{t("settings.newSecret.kindLine", { service: candidate.label, type: typeLabel(candidate) })}</option>)}
            </select>
          )}
        </Field>
      )}
      <Field id="new-secret-name" label={t("settings.secrets.name")} required error={fieldError("name")}>
        {(control) => <input {...control} type="text" maxLength={128} placeholder={t("settings.secrets.namePlaceholder")} value={values.name} onChange={(event) => { setNameTouched(true); setValues({ ...values, name: event.target.value }); }} />}
      </Field>
      {kind === undefined ? null : kind.type === "template" ? (
        <>
          <Field id="new-secret-template" label={kind.secret.label ?? t("settings.newSecret.templateAddress")} required error={fieldError("credential.address")}
            help={kind.secret.help ?? (template?.fields.length === 0 ? t("settings.newSecret.addressHelp") : t("settings.newSecret.templateHelp", { tags: (template?.fields ?? []).map((field, index) => `{${String(index + 1)}} ${field.label}`).join(", ") }))}>
            {(control) => (template?.fields.length === 0
              ? <PasswordInput control={control} autoComplete="off" value={values.address} onChange={(next) => { set({ address: next }); }} />
              : <input {...control} type="text" inputMode="url" spellCheck={false} placeholder="https://api.example.com/{1}?key={2}" value={values.address} onChange={(event) => { set({ address: event.target.value }); }} />)}
          </Field>
          {(template?.fields ?? []).map((field, index) => {
            const id = `new-secret-field-${String(index)}`;
            const value = values.fields[index] ?? "";
            const change = (next: string): void => { const fields = [...values.fields]; fields[index] = next; set({ fields }); };
            return (
              <Field key={id} id={id} label={`{${String(index + 1)}} ${field.label}`} required error={fieldError(`credential.values.${String(index)}`) ?? errors.fields[`credential.values.${String(index)}.0`]}
                help={field.list === true ? [field.help, t("settings.newSecret.listHelp")].filter((part) => part !== undefined).join(" ") : field.help}>
                {(control) => (field.list === true
                  ? <textarea {...control} rows={3} value={value} onChange={(event) => { change(event.target.value); }} />
                  : <PasswordInput control={control} autoComplete="off" value={value} onChange={change} />)}
              </Field>
            );
          })}
        </>
      ) : (
        <>
          {kind.type === "key" ? (
            <Field id="new-secret-value" label={typeLabel(kind)} required help={kind.secret.help} error={fieldError("credential.value")}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={values.value} onChange={(value) => { set({ value }); }} />}
            </Field>
          ) : (
            <>
              <Field id="new-secret-username" label={t("settings.widgetEditor.username")} required help={kind.secret.help} error={fieldError("credential.username")}>
                {(control) => <input {...control} type="text" autoComplete="off" value={values.username} onChange={(event) => { set({ username: event.target.value }); }} />}
              </Field>
              <Field id="new-secret-password" label={t("settings.widgetEditor.password")} required error={fieldError("credential.password")}>
                {(control) => <PasswordInput control={control} autoComplete="new-password" value={values.password} onChange={(password) => { set({ password }); }} />}
              </Field>
            </>
          )}
          <Field id="new-secret-address" label={t("settings.newSecret.serviceAddress", { service: kind.label })} required error={fieldError("address") ?? fieldError("allowedOrigins")}
            help={fullAddress ? t("settings.newSecret.addressFullHelp", { service: kind.label }) : t("settings.newSecret.addressBaseHelp", { service: kind.label })}>
            {(control) => <input {...control} type="text" inputMode="url" spellCheck={false} placeholder={fullAddress ? "https://ha.lan:8123/api/calendars/calendar.family" : "http://sonarr.lan:8989"} value={values.address} onChange={(event) => { set({ address: event.target.value }); }} />}
          </Field>
        </>
      )}
      {exposure.unencrypted ? <p className="warning" role="note"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.widgetEditor.unencryptedWarning")}</p> : null}
      {exposure.inAddress ? <p className="muted">{t("settings.widgetEditor.inAddressNote")}</p> : null}
      {status === undefined ? null : <p className="muted" role="status">{status}</p>}
    </Dialog>
  );
}

function originOf(url: string): string {
  try {
    return new URL(url.replace(/\{[1-9]\}/g, "x")).origin;
  } catch {
    return "";
  }
}
