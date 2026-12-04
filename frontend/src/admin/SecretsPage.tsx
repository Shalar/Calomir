/**
 * Purpose: Settings → Widgets → Secrets: the keys, logins and private addresses Calomir holds for widgets (Shared),
 *          and people's own sources in widgets, under pseudonyms (Personal).
 * Responsibilities: List secrets (name, type, description, allowed addresses, which widgets use them); edit one in a
 *                   dialog shaped by its type (its value changes only if a new one is typed); delete one that nothing
 *                   uses, after a confirmation.
 * Public APIs: SecretsPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../ui (Dialog, ConfirmDialog, PasswordInput, Field,
 *               form-errors)
 * Notes: Secrets are added in a widget's settings, next to the service they're for, which knows what kind of secret it
 *        needs; this page only looks after them. Values are write-only: the server never sends them back, so the form
 *        can't show them. A widget can send a secret only to the addresses listed here, whoever configures the
 *        widget; a private address only to its own. A secret's type can't change. Needs secrets.manage. A secret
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
import { PersonalSources } from "./PersonalSources.js";
import { useResource } from "./use-resource.js";

type SecretType = "key" | "login" | "address";

interface SecretView {
  readonly id: string;
  readonly name: string;
  readonly type: SecretType;
  readonly description: string;
  readonly allowedOrigins: readonly string[];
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
  readonly address: string;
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
  return { id: secret.id, type: secret.type, name: secret.name, description: secret.description, value: "", username: "", password: "", address: "", origins: secret.allowedOrigins.join("\n") };
}

export function SecretsPage(): JSX.Element {
  const { t } = useTranslation();
  const secrets = useResource(useCallback(() => getJson<SecretView[]>("/api/admin/secrets"), []));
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
    address: { invalid: t("settings.widgetEditor.privateAddressFormat") },
    allowedOrigins: { required: t("settings.secrets.originsRequired") },
    "allowedOrigins.*": { invalid: t("settings.secrets.originFormat"), too_long: t("settings.secrets.originFormat") },
  };
  const save = async (current: Draft): Promise<void> => {
    const allowedOrigins = current.origins.split(/\s+/).filter((origin) => origin !== "");
    const loginHalf = current.type === "login" && (current.username === "") !== (current.password === "");
    const missing: FieldIssue[] = [
      ...(current.name.trim() === "" ? [{ path: "name", code: "required" } as const] : []),
      ...(current.type !== "address" && allowedOrigins.length === 0 ? [{ path: "allowedOrigins", code: "required" } as const] : []),
      ...(loginHalf ? [{ path: current.username === "" ? "username" : "password", code: "required" } as const] : []),
    ];
    if (missing.length > 0) {
      setErrors(formErrors(missing, spec));
      return;
    }
    const values = current.type === "key" ? (current.value === "" ? {} : { value: current.value })
      : current.type === "login" ? (current.username === "" ? {} : { username: current.username, password: current.password })
        : (current.address.trim() === "" ? {} : { address: current.address.trim() });
    const body = { type: current.type, name: current.name.trim(), description: current.description.trim(), ...(current.type === "address" ? {} : { allowedOrigins }), ...values };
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
      {secrets.error === undefined ? null : <p className="error" role="alert">{secrets.error}</p>}
      {secrets.data?.length === 0 ? <p className="muted">{t("settings.secrets.none")}</p> : (
        <div className="table-wrap">
          <table className="stack-on-phone">
            <thead><tr><th scope="col">{t("settings.secrets.name")}</th><th scope="col">{t("settings.secrets.type")}</th><th scope="col">{t("settings.secrets.origins")}</th><th scope="col">{t("settings.secrets.usedBy")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
            <tbody>
              {(secrets.data ?? []).map((secret) => (
                <tr key={secret.id}>
                  <td>{secret.name}{secret.description === "" ? null : <span className="detail-line muted">{secret.description}</span>}</td>
                  <td>{t(`settings.widgetEditor.secretTypes.${secret.type}`)}</td>
                  <td>
                    {secret.allowedOrigins.map((origin) => <code key={origin} className="origin">{origin}</code>)}
                    {secret.allowedOrigins.some(unencryptedBeyond) ? <span className="detail-line warning-text"><i className="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {t("settings.secrets.unencrypted")}</span> : null}
                  </td>
                  <td>{secret.usedBy.length === 0 ? <span className="muted">{t("common.nothing")}</span> : secret.usedBy.join(", ")}</td>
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
          {draft.type === "address" ? (
            <Field id="secret-address" label={t("settings.secrets.newAddress")} help={t("settings.secrets.addressHelp")} error={errors.fields["address"]}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={draft.address} onChange={(address) => { setDraft({ ...draft, address }); }} />}
            </Field>
          ) : (
            <Field id="secret-origins" label={t("settings.secrets.origins")} required help={t("settings.secrets.originsHelp")} error={errorWithin(errors, "allowedOrigins")}>
              {(control) => <textarea {...control} rows={3} spellCheck={false} placeholder="http://sonarr.lan:8989" value={draft.origins} onChange={(event) => { setDraft({ ...draft, origins: event.target.value }); }} />}
            </Field>
          )}
        </Dialog>
      )}
      {deleting === undefined ? null : (
        <ConfirmDialog title={t("settings.secrets.deleteTitle", { name: deleting.name })} message={t("settings.secrets.deleteText")} confirmLabel={t("common.delete")}
          error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/secrets/${deleting.id}`))} />
      )}
      </div>
    </section>
  );
}
