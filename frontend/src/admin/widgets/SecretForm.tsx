/**
 * Purpose: Entering a new secret: its state, test and save (useSecretForm) and its fields (SecretFormFields), for the
 *          New secret dialog and for adding a widget, where they show inline under a service.
 * Responsibilities: Choose what it's for (a pair of service and secret type; fixed when there's one), name it, enter
 *                   its credential (a key, a username and password, or a template: an address with {1}, {2}… tags and
 *                   a value for each field, a list field one value per line) and, for a key or login, the service's
 *                   address (or take it from the caller). Test it; save only after a test passes, any change asking for
 *                   a new test. Hand the saved secret back.
 * Public APIs: useSecretForm, SecretForm, SecretFormFields, SavedSecret
 * Dependencies: react, react-i18next, ../../api/http, ../../ui (Field, PasswordInput, form-errors), ./exposure,
 *               ./widget-admin-types
 * Notes: The server checks the test too (POST /api/admin/secrets/test gives a token for exactly what was tested), so
 *        this only spares a refused save. Values live in this form only until saved; nothing reads them back.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { postJson } from "../../api/http.js";
import { Field } from "../../ui/Field.js";
import { formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import { PasswordInput } from "../../ui/PasswordInput.js";
import { exposureOf } from "./exposure.js";
import type { SecretChoice, SecretKind } from "./widget-admin-types.js";

/** A secret just saved, as a widget's service needs it: its choice entry and the address it was tested at. */
export interface SavedSecret {
  readonly choice: SecretChoice;
  /** The address it was tested at (a key or login), or its own origin (a template). */
  readonly address: string;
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

interface Options {
  /** The pairs to choose from; one means it's fixed. */
  readonly kinds: readonly SecretKind[];
  /** A starting name. */
  readonly name?: string | undefined;
  /** A starting address; with `fixedAddress`, the address it's for (the field isn't shown, and follows this). */
  readonly address?: string | undefined;
  readonly fixedAddress?: boolean;
}

export interface SecretForm {
  readonly kinds: readonly SecretKind[];
  readonly kind: SecretKind | undefined;
  readonly kindKey: string;
  readonly values: Values;
  readonly token: string | undefined;
  readonly status: string | undefined;
  readonly errors: FormErrors;
  readonly fixedAddress: boolean;
  readonly chooseKind: (key: string) => void;
  readonly rename: (name: string) => void;
  readonly set: (change: Partial<Values>) => void;
  /** Tests what's entered; true when it passed. */
  readonly runTest: () => Promise<boolean>;
  /** Saves it (testing first if it hasn't passed); the saved secret, or undefined when it couldn't be. */
  readonly save: () => Promise<SavedSecret | undefined>;
}

export const kindKeyOf = (kind: SecretKind): string => `${kind.service}|${kind.type}|${kind.secret.type === "template" ? String(kind.secret.fields.length) : ""}`;

function originOf(url: string): string {
  try {
    return new URL(url.replace(/\{[1-9]\}/g, "x")).origin;
  } catch {
    return "";
  }
}

export function useSecretForm(options: Options): SecretForm {
  const { t } = useTranslation();
  const only = options.kinds.length === 1 ? options.kinds[0] : undefined;
  const [kindKey, setKindKey] = useState(only === undefined ? "" : kindKeyOf(only));
  const kind = options.kinds.find((candidate) => kindKeyOf(candidate) === kindKey);
  const typeLabel = (candidate: SecretKind): string => candidate.secret.label ?? t(`settings.widgetEditor.secretTypes.${candidate.type}`);
  /** A name to start from: "Sonarr API key", or a plain address's service ("Calendar feed (ICS)"). */
  const defaultName = (candidate: SecretKind | undefined): string => (candidate === undefined ? ""
    : candidate.secret.type === "template" && candidate.secret.fields.length === 0 ? candidate.label : `${candidate.label} ${typeLabel(candidate)}`);
  const [values, setValues] = useState<Values>({ name: options.name ?? defaultName(kind), address: options.address ?? "", value: "", username: "", password: "", fields: [] });
  // Until the name is typed in, it follows the kind chosen.
  const [nameTouched, setNameTouched] = useState(options.name !== undefined);
  const [token, setToken] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const set = (change: Partial<Values>): void => {
    setValues((current) => ({ ...current, ...change }));
    // Anything changed must be tested again.
    setToken(undefined);
    setStatus(undefined);
  };
  const fixedAddress = options.fixedAddress === true;
  // An address given by the caller is followed (the service's address, typed above the form).
  useEffect(() => {
    if (fixedAddress && options.address !== undefined && options.address !== values.address) {
      set({ address: options.address });
    }
  }, [fixedAddress, options.address]);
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
  const test = async (): Promise<string | undefined> => {
    const sent = credential();
    if (kind === undefined || sent === undefined) {
      setErrors({ ...NO_ERRORS, fields: { service: t("settings.newSecret.kindRequired") }, first: "service" });
      return undefined;
    }
    setErrors(NO_ERRORS);
    setStatus(t("settings.widgetEditor.testing"));
    try {
      const passed = await postJson<{ token: string }>("/api/admin/secrets/test", { service: kind.service, address, credential: sent });
      setToken(passed.token);
      setStatus(t("settings.newSecret.passed"));
      return passed.token;
    } catch (caught: unknown) {
      setToken(undefined);
      setStatus(undefined);
      setErrors(formErrorsFrom(caught, spec));
      return undefined;
    }
  };
  const save = async (): Promise<SavedSecret | undefined> => {
    const sent = credential();
    const passed = token ?? await test();
    if (kind === undefined || sent === undefined || passed === undefined) {
      return undefined;
    }
    if (values.name.trim() === "") {
      setErrors({ ...NO_ERRORS, fields: { name: t("settings.secrets.nameRequired") }, first: "name" });
      return undefined;
    }
    try {
      const made = await postJson<{ id: string }>("/api/admin/secrets", {
        name: values.name.trim(), service: kind.service, credential: sent, ...(kind.type === "template" ? {} : { allowedOrigins: [address] }), test: { token: passed, address },
      });
      const origin = kind.type === "template" ? originOf(values.address.trim()) : address;
      const list = template?.fields.findIndex((field) => field.list === true) ?? -1;
      const choices = list < 0 ? null : (((sent["values"] as unknown[])[list] as string[] | undefined) ?? []);
      return { choice: { id: made.id, name: values.name.trim(), type: kind.type, service: kind.service, allowedOrigins: [origin], choices }, address: origin };
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, spec));
      return undefined;
    }
  };
  return {
    kinds: options.kinds, kind, kindKey, values, token, status, errors, fixedAddress,
    chooseKind: (key: string): void => {
      const next = options.kinds.find((candidate) => kindKeyOf(candidate) === key);
      setKindKey(key);
      set({ fields: [], ...(nameTouched ? {} : { name: defaultName(next) }) });
    },
    rename: (name: string): void => { setNameTouched(true); setValues((current) => ({ ...current, name })); },
    set,
    runTest: async (): Promise<boolean> => (await test()) !== undefined,
    save,
  };
}

/** The form's fields; ids start with `idPrefix` (one form per service when adding a widget). */
export function SecretFormFields(props: { readonly form: SecretForm; readonly idPrefix: string }): JSX.Element {
  const { t } = useTranslation();
  const { form, idPrefix } = props;
  const { kind, values, errors } = form;
  const typeLabel = (candidate: SecretKind): string => candidate.secret.label ?? t(`settings.widgetEditor.secretTypes.${candidate.type}`);
  const template = kind?.secret.type === "template" ? kind.secret : undefined;
  const fieldError = (path: string): string | undefined => errors.fields[path];
  const exposure = exposureOf(kind?.secret, values.address);
  const fullAddress = kind?.url === "full";
  return (
    <>
      {form.kinds.length === 1 && kind !== undefined ? <p><strong>{t("settings.newSecret.kindLine", { service: kind.label, type: typeLabel(kind) })}</strong></p> : (
        <Field id={`${idPrefix}-kind`} label={t("settings.newSecret.kind")} required error={fieldError("service")}
          help={kind === undefined ? (form.kinds.length === 0 ? t("settings.newSecret.noKinds") : undefined) : t("settings.newSecret.usedBy", { widgets: kind.widgets.join(", ") })}>
          {(control) => (
            <select {...control} value={form.kindKey} onChange={(event) => { form.chooseKind(event.target.value); }}>
              <option value="">{t("settings.newSecret.chooseKind")}</option>
              {form.kinds.map((candidate) => <option key={kindKeyOf(candidate)} value={kindKeyOf(candidate)}>{t("settings.newSecret.kindLine", { service: candidate.label, type: typeLabel(candidate) })}</option>)}
            </select>
          )}
        </Field>
      )}
      <Field id={`${idPrefix}-name`} label={t("settings.secrets.name")} required error={fieldError("name")}>
        {(control) => <input {...control} type="text" maxLength={128} placeholder={t("settings.secrets.namePlaceholder")} value={values.name} onChange={(event) => { form.rename(event.target.value); }} />}
      </Field>
      {kind === undefined ? null : kind.type === "template" ? (
        <>
          <Field id={`${idPrefix}-template`} label={kind.secret.label ?? t("settings.newSecret.templateAddress")} required error={fieldError("credential.address")}
            help={kind.secret.help ?? (template?.fields.length === 0 ? t("settings.newSecret.addressHelp") : t("settings.newSecret.templateHelp", { tags: (template?.fields ?? []).map((field, index) => `{${String(index + 1)}} ${field.label}`).join(", ") }))}>
            {(control) => (template?.fields.length === 0
              ? <PasswordInput control={control} autoComplete="off" value={values.address} onChange={(next) => { form.set({ address: next }); }} />
              : <input {...control} type="text" inputMode="url" spellCheck={false} placeholder="https://api.example.com/{1}?key={2}" value={values.address} onChange={(event) => { form.set({ address: event.target.value }); }} />)}
          </Field>
          {(template?.fields ?? []).map((field, index) => {
            const id = `${idPrefix}-field-${String(index)}`;
            const value = values.fields[index] ?? "";
            const change = (next: string): void => { const fields = [...values.fields]; fields[index] = next; form.set({ fields }); };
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
            <Field id={`${idPrefix}-value`} label={typeLabel(kind)} required help={kind.secret.help} error={fieldError("credential.value")}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={values.value} onChange={(value) => { form.set({ value }); }} />}
            </Field>
          ) : (
            <>
              <Field id={`${idPrefix}-username`} label={t("settings.widgetEditor.username")} required help={kind.secret.help} error={fieldError("credential.username")}>
                {(control) => <input {...control} type="text" autoComplete="off" value={values.username} onChange={(event) => { form.set({ username: event.target.value }); }} />}
              </Field>
              <Field id={`${idPrefix}-password`} label={t("settings.widgetEditor.password")} required error={fieldError("credential.password")}>
                {(control) => <PasswordInput control={control} autoComplete="new-password" value={values.password} onChange={(password) => { form.set({ password }); }} />}
              </Field>
            </>
          )}
          {form.fixedAddress ? (fieldError("address") ?? fieldError("allowedOrigins")) === undefined ? null : <p className="error">{fieldError("address") ?? fieldError("allowedOrigins")}</p> : (
            <Field id={`${idPrefix}-address`} label={t("settings.newSecret.serviceAddress", { service: kind.label })} required error={fieldError("address") ?? fieldError("allowedOrigins")}
              help={fullAddress ? t("settings.newSecret.addressFullHelp", { service: kind.label }) : t("settings.newSecret.addressBaseHelp", { service: kind.label })}>
              {(control) => <input {...control} type="text" inputMode="url" spellCheck={false} placeholder={fullAddress ? "https://ha.lan:8123/api/calendars/calendar.family" : "http://sonarr.lan:8989"} value={values.address} onChange={(event) => { form.set({ address: event.target.value }); }} />}
            </Field>
          )}
        </>
      )}
      {/* With the address given, its service shows these. */}
      {exposure.unencrypted && !form.fixedAddress ? <p className="warning" role="note"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.widgetEditor.unencryptedWarning")}</p> : null}
      {exposure.inAddress && !form.fixedAddress ? <p className="muted">{t("settings.widgetEditor.inAddressNote")}</p> : null}
      {form.status === undefined ? null : <p className="muted" role="status">{form.status}</p>}
    </>
  );
}
