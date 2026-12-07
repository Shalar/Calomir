/**
 * Purpose: Settings → Widgets → Secrets: the keys, logins and addresses Calomir holds for widgets (Shared),
 *          and people's own sources in widgets, under pseudonyms (Personal).
 * Responsibilities: List secrets (name, the service it's for, type, a template's list, description, allowed
 *                   addresses, which widgets use them); add one (NewSecretDialog: chosen from the pairs installed
 *                   widgets take, tested before it's saved); edit one in a dialog shaped by its type (its value changes
 *                   only if a new one is typed); delete one that nothing uses, after a confirmation.
 * Public APIs: SecretsPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ./widgets/NewSecretDialog, ../ui (Dialog, ConfirmDialog, PasswordInput, Field,
 *               form-errors)
 * Notes: Secrets are added here or in a widget's settings (the same dialog). Values are write-only: the server never sends them back, so the form
 *        can't show them. A widget can send a secret only to the addresses listed here, whoever configures the
 *        widget; a template only to its own address's site. A secret's type can't change. Needs secrets.manage. A secret
 *        allowed to go over plain http:// beyond the local network is marked (widgets/exposure).
 *        Missing fields and the server's refusals show next to the field they concern.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, putJson } from "../api/http.js";
import type { FieldIssue } from "../api/field-issues.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { Dialog } from "../ui/Dialog.js";
import { Field } from "../ui/Field.js";
import { errorWithin, formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../ui/form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { isPrivateHost } from "./widgets/exposure.js";
import { NewSecretDialog } from "./widgets/NewSecretDialog.js";
import type { SecretKind, SecretSpec, SecretType } from "./widgets/widget-admin-types.js";

type TemplateSpecView = Extract<SecretSpec, { type: "template" }>;
import { PersonalSources } from "./PersonalSources.js";
import { useResource } from "./use-resource.js";

interface SecretView {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  readonly service: string;
  readonly description: string;
  readonly allowedOrigins: readonly string[];
  readonly choices: readonly string[] | null;
  readonly usedBy: readonly string[];
}

interface Draft {
  readonly id: string;
  readonly type: SecretType;
  readonly name: string;
  readonly description: string;
  /** New values; empty keeps the stored one. */
  readonly value: string;
  readonly username: string;
  readonly password: string;
  /** A template's new address, and its new values (one per field; a list field one per line). */
  readonly address: string;
  readonly fields: readonly string[];
  readonly origins: string;
}

/** An allowed address the secret would reach unencrypted, beyond the local network. */
function unencryptedBeyond(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && !isPrivateHost(url.hostname);
  } catch {
    return false;
  }
}

function draftOf(secret: SecretView): Draft {
  return { id: secret.id, type: secret.type, name: secret.name, description: secret.description, value: "", username: "", password: "", address: "", fields: [], origins: secret.allowedOrigins.join("\n") };
}

export function SecretsPage(): JSX.Element {
  const { t } = useTranslation();
  const secrets = useResource(useCallback(() => getJson<SecretView[]>("/api/admin/secrets"), []));
  // The pairs installed widgets take: what "Add a secret" offers, and a template's fields when editing one.
  const kinds = useResource(useCallback(() => getJson<SecretKind[]>("/api/admin/secrets/kinds"), []));
  const [adding, setAdding] = useState(false);
  /** A service's name as installed widgets call it ("Sonarr"), or its slug when no widget declares it any more. */
  const serviceLabel = (service: string): string => kinds.data?.find((kind) => kind.service === service)?.label ?? service;
  const templateOf = (secret: { readonly service: string }): TemplateSpecView | undefined => {
    const found = kinds.data?.find((kind) => kind.type === "template" && kind.service === secret.service)?.secret;
    return found?.type === "template" ? found : undefined;
  };
  const [draft, setDraft] = useState<Draft | undefined>(undefined);
  const [tab, setTab] = useState<"shared" | "personal">("shared");
  const [deleting, setDeleting] = useState<SecretView | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const close = (): void => { setDraft(undefined); setDeleting(undefined); setError(undefined); setErrors(NO_ERRORS); };
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    const failed = await secrets.attempt(work);
    setError(failed);
    if (failed === undefined) {
      setDraft(undefined);
      setDeleting(undefined);
    }
    return failed === undefined;
  };
  const spec: FormSpec = {
    name: { required: t("settings.secrets.nameRequired"), duplicate: t("settings.secrets.nameTaken") },
    description: {},
    value: { required: t("settings.secrets.valueRequired"), invalid: t("settings.widgetEditor.secretCharacters") },
    username: { required: t("settings.widgetEditor.usernameRequired"), invalid: t("settings.widgetEditor.usernameCharacters") },
    password: { required: t("settings.secrets.bothRequired"), invalid: t("settings.widgetEditor.secretCharacters") },
    "credential.value": { required: t("settings.secrets.valueRequired"), invalid: t("settings.widgetEditor.secretCharacters") },
    "credential.username": { required: t("settings.widgetEditor.usernameRequired"), invalid: t("settings.widgetEditor.usernameCharacters") },
    "credential.password": { required: t("settings.secrets.bothRequired"), invalid: t("settings.widgetEditor.secretCharacters") },
    "credential.address": { invalid_url: t("settings.newSecret.templateFormat"), invalid: t("settings.newSecret.templateFormat") },
    "credential.values.*": { required: t("settings.newSecret.fieldRequired"), invalid: t("settings.newSecret.fieldInvalid") },
    "credential.values.*.*": { required: t("settings.newSecret.fieldRequired"), invalid: t("settings.newSecret.fieldInvalid") },
    allowedOrigins: { required: t("settings.secrets.originsRequired") },
    "allowedOrigins.*": { invalid: t("settings.secrets.originFormat"), too_long: t("settings.secrets.originFormat") },
  };
  const save = async (current: Draft): Promise<void> => {
    const allowedOrigins = current.origins.split(/\s+/).filter((origin) => origin !== "");
    const loginHalf = current.type === "login" && (current.username === "") !== (current.password === "");
    const missing: FieldIssue[] = [
      ...(current.name.trim() === "" ? [{ path: "name", code: "required" } as const] : []),
      ...(current.type !== "template" && allowedOrigins.length === 0 ? [{ path: "allowedOrigins", code: "required" } as const] : []),
      ...(loginHalf ? [{ path: current.username === "" ? "username" : "password", code: "required" } as const] : []),
    ];
    if (missing.length > 0) {
      setErrors(formErrors(missing, spec));
      return;
    }
    const template = current.type === "template" ? templateOf(secrets.data?.find((secret) => secret.id === current.id) ?? { service: "" }) : undefined;
    // A new credential only when something was typed: a template's address and values change together.
    const credential = current.type === "key" ? (current.value === "" ? undefined : { type: "key", value: current.value })
      : current.type === "login" ? (current.username === "" ? undefined : { type: "login", username: current.username, password: current.password })
        : current.address.trim() === "" ? undefined : {
          type: "template", address: current.address.trim(),
          values: (template?.fields ?? []).map((field, index) => {
            const text = current.fields[index] ?? "";
            return field.list === true ? text.split("\n").map((line) => line.trim()).filter((line) => line !== "") : text;
          }),
        };
    const body = { type: current.type, name: current.name.trim(), description: current.description.trim(), ...(current.type === "template" ? {} : { allowedOrigins }), ...(credential === undefined ? {} : { credential }) };
    try {
      await putJson(`/api/admin/secrets/${current.id}`, body);
      close();
      await secrets.reload();
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, spec));
    }
  };

  return (
    <section className="page">
      <h1>{t("settings.pages.secrets")}</h1>
      <div className="dialog-tabs" role="tablist" aria-label={t("settings.secrets.kinds")}>
        {(["shared", "personal"] as const).map((key) => (
          <button key={key} id={`secrets-tab-${key}`} type="button" role="tab" className={`tab${tab === key ? " active" : ""}`} aria-selected={tab === key} aria-controls={`secrets-panel-${key}`}
            tabIndex={tab === key ? 0 : -1} onClick={() => { setTab(key); }}>{t(key === "shared" ? "settings.secrets.tabShared" : "settings.secrets.tabPersonal")}</button>
        ))}
      </div>
      <div id="secrets-panel-personal" role="tabpanel" aria-labelledby="secrets-tab-personal" hidden={tab !== "personal"}>
        {tab === "personal" ? <PersonalSources from="/api/admin/secrets/personal" removeAt={(id) => `/api/admin/secrets/personal/${id}`} everyone /> : null}
      </div>
      <div id="secrets-panel-shared" role="tabpanel" aria-labelledby="secrets-tab-shared" hidden={tab !== "shared"}>
      <p className="muted">{t("settings.secrets.intro")}</p>
      <div className="row"><button type="button" onClick={() => { setAdding(true); }}>{t("settings.newSecret.add")}</button></div>
      {secrets.error === undefined ? null : <p className="error" role="alert">{secrets.error}</p>}
      {secrets.data?.length === 0 ? <p className="muted">{t("settings.secrets.none")}</p> : (
        <div className="table-wrap">
          <table className="stack-on-phone">
            <thead><tr><th scope="col">{t("settings.secrets.name")}</th><th scope="col">{t("settings.secrets.service")}</th><th scope="col">{t("settings.secrets.type")}</th><th scope="col">{t("settings.secrets.origins")}</th><th scope="col">{t("settings.secrets.usedBy")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
            <tbody>
              {(secrets.data ?? []).map((secret) => (
                <tr key={secret.id}>
                  <td>{secret.name}{secret.description === "" ? null : <span className="detail-line muted">{secret.description}</span>}</td>
                  <td data-label={t("settings.secrets.service")}>{serviceLabel(secret.service)}</td>
                  <td data-label={t("settings.secrets.type")}>{t(`settings.widgetEditor.secretTypes.${secret.type}`)}{secret.choices === null ? null : <span className="detail-line muted">{secret.choices.join(", ")}</span>}</td>
                  <td data-label={t("settings.secrets.origins")}>
                    {secret.allowedOrigins.map((origin) => <code key={origin} className="origin">{origin}</code>)}
                    {secret.allowedOrigins.some(unencryptedBeyond) ? <span className="detail-line warning-text"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.secrets.unencrypted")}</span> : null}
                  </td>
                  <td data-label={t("settings.secrets.usedBy")}>{secret.usedBy.length === 0 ? <span className="muted">{t("common.nothing")}</span> : secret.usedBy.join(", ")}</td>
                  <td>
                    <div className="row">
                      <button type="button" className="secondary" aria-label={t("settings.secrets.editSecret", { name: secret.name })} onClick={() => { setDraft(draftOf(secret)); }}>{t("common.edit")}</button>
                      <button type="button" className="secondary" aria-label={t("settings.secrets.deleteSecret", { name: secret.name })} disabled={secret.usedBy.length > 0}
                        title={secret.usedBy.length > 0 ? t("settings.secrets.inUse") : undefined} onClick={() => { setDeleting(secret); }}>{t("common.delete")}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft === undefined ? null : (
        <Dialog title={t("settings.secrets.editTitle", { name: draft.name })} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors}
          onCancel={close} onSubmit={() => { void save(draft); }}
          actions={<><button type="submit">{t("common.save")}</button><button type="button" className="secondary" onClick={close}>{t("common.cancel")}</button></>}>
          <p className="muted">{t("settings.secrets.typeIs", { type: t(`settings.widgetEditor.secretTypes.${draft.type}`) })}</p>
          <Field id="secret-name" label={t("settings.secrets.name")} required error={errors.fields["name"]}>
            {(control) => <input {...control} type="text" maxLength={128} placeholder={t("settings.secrets.namePlaceholder")} value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }); }} />}
          </Field>
          <Field id="secret-description" label={t("settings.secrets.description")} optional error={errors.fields["description"]}>
            {(control) => <input {...control} type="text" maxLength={500} value={draft.description} onChange={(event) => { setDraft({ ...draft, description: event.target.value }); }} />}
          </Field>
          {draft.type === "key" ? (
            <Field id="secret-value" label={t("settings.secrets.newValue")} error={errors.fields["value"]}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={draft.value} onChange={(value) => { setDraft({ ...draft, value }); }} />}
            </Field>
          ) : null}
          {draft.type === "login" ? (
            <>
              <Field id="secret-username" label={t("settings.secrets.newUsername")} help={t("settings.secrets.loginHelp")} error={errors.fields["username"]}>
                {(control) => <input {...control} type="text" autoComplete="off" value={draft.username} onChange={(event) => { setDraft({ ...draft, username: event.target.value }); }} />}
              </Field>
              <Field id="secret-password" label={t("settings.secrets.newPassword")} error={errors.fields["password"]}>
                {(control) => <PasswordInput control={control} autoComplete="new-password" value={draft.password} onChange={(password) => { setDraft({ ...draft, password }); }} />}
              </Field>
            </>
          ) : null}
          {draft.type === "template" ? (
            <>
              <Field id="secret-address" label={t("settings.secrets.newTemplate")} error={errors.fields["credential.address"]}>
                {(control) => <PasswordInput control={control} autoComplete="off" value={draft.address} onChange={(address) => { setDraft({ ...draft, address }); }} />}
              </Field>
              {draft.address.trim() === "" ? null : (templateOf(secrets.data?.find((secret) => secret.id === draft.id) ?? { service: "" })?.fields ?? []).map((field, index) => (
                <Field key={field.label} id={`secret-field-${String(index)}`} label={`{${String(index + 1)}} ${field.label}`} required help={field.list === true ? t("settings.newSecret.listHelp") : field.help}
                  error={errors.fields[`credential.values.${String(index)}`]}>
                  {(control) => (field.list === true
                    ? <textarea {...control} rows={3} value={draft.fields[index] ?? ""} onChange={(event) => { const fields = [...draft.fields]; fields[index] = event.target.value; setDraft({ ...draft, fields }); }} />
                    : <PasswordInput control={control} autoComplete="off" value={draft.fields[index] ?? ""} onChange={(next) => { const fields = [...draft.fields]; fields[index] = next; setDraft({ ...draft, fields }); }} />)}
                </Field>
              ))}
            </>
          ) : (
            <Field id="secret-origins" label={t("settings.secrets.origins")} required help={t("settings.secrets.originsHelp")} error={errorWithin(errors, "allowedOrigins")}>
              {(control) => <textarea {...control} rows={3} spellCheck={false} placeholder="http://sonarr.lan:8989" value={draft.origins} onChange={(event) => { setDraft({ ...draft, origins: event.target.value }); }} />}
            </Field>
          )}
        </Dialog>
      )}
      {!adding ? null : (
        <NewSecretDialog kinds={kinds.data ?? []} onCancel={() => { setAdding(false); }}
          onSaved={() => { setAdding(false); void secrets.reload(); }} />
      )}
      {deleting === undefined ? null : (
        <ConfirmDialog title={t("settings.secrets.deleteTitle", { name: deleting.name })} message={t("settings.secrets.deleteText")} confirmLabel={t("common.delete")}
          error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/secrets/${deleting.id}`))} />
      )}
      </div>
    </section>
  );
}
