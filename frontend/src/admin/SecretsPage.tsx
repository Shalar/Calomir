/**
 * Purpose: Settings → Widgets → Secrets: the API keys Calomir holds for widgets.
 * Responsibilities: List secrets (name, description, allowed addresses, which widgets use them); add and edit one in a
 *                   dialog (its value changes only if a new one is typed); delete one that nothing uses, after a
 *                   confirmation.
 * Public APIs: SecretsPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../ui (Dialog, ConfirmDialog, PasswordInput, Field,
 *               form-errors)
 * Notes: Values are write-only: the server never sends them back, so the form can't show them. A widget can send a
 *        secret only to the addresses listed here, whoever configures the widget. Needs secrets.manage.
 *        Missing fields and the server's refusals show next to the field they concern.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, postJson, putJson } from "../api/http.js";
import type { FieldIssue } from "../api/field-issues.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { Dialog } from "../ui/Dialog.js";
import { Field } from "../ui/Field.js";
import { errorWithin, formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../ui/form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { useResource } from "./use-resource.js";

interface SecretView {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly allowedOrigins: readonly string[];
  readonly usedBy: readonly string[];
}

interface Draft {
  readonly id: string | undefined;
  readonly name: string;
  readonly description: string;
  readonly value: string;
  readonly origins: string;
}

const EMPTY: Draft = { id: undefined, name: "", description: "", value: "", origins: "" };

export function SecretsPage(): JSX.Element {
  const { t } = useTranslation();
  const secrets = useResource(useCallback(() => getJson<SecretView[]>("/api/admin/secrets"), []));
  const [draft, setDraft] = useState<Draft | undefined>(undefined);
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
    value: { required: t("settings.secrets.valueRequired") },
    allowedOrigins: { required: t("settings.secrets.originsRequired") },
    "allowedOrigins.*": { invalid: t("settings.secrets.originFormat"), too_long: t("settings.secrets.originFormat") },
  };
  const save = async (current: Draft): Promise<void> => {
    const allowedOrigins = current.origins.split(/\s+/).filter((origin) => origin !== "");
    const missing: FieldIssue[] = [
      ...(current.name.trim() === "" ? [{ path: "name", code: "required" } as const] : []),
      ...(current.id === undefined && current.value === "" ? [{ path: "value", code: "required" } as const] : []),
      ...(allowedOrigins.length === 0 ? [{ path: "allowedOrigins", code: "required" } as const] : []),
    ];
    if (missing.length > 0) {
      setErrors(formErrors(missing, spec));
      return;
    }
    const body = { name: current.name.trim(), description: current.description.trim(), allowedOrigins, ...(current.value === "" ? {} : { value: current.value }) };
    try {
      await (current.id === undefined ? postJson("/api/admin/secrets", body) : putJson(`/api/admin/secrets/${current.id}`, body));
      close();
      await secrets.reload();
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, spec));
    }
  };

  return (
    <section className="page">
      <h1>{t("settings.pages.secrets")}</h1>
      <p className="muted">{t("settings.secrets.intro")}</p>
      {secrets.error === undefined ? null : <p className="error" role="alert">{secrets.error}</p>}
      <div className="row"><button type="button" onClick={() => { setDraft(EMPTY); }}>{t("settings.secrets.add")}</button></div>
      {secrets.data?.length === 0 ? <p className="muted">{t("settings.secrets.none")}</p> : (
        <div className="table-wrap">
          <table className="stack-on-phone">
            <thead><tr><th scope="col">{t("settings.secrets.name")}</th><th scope="col">{t("settings.secrets.origins")}</th><th scope="col">{t("settings.secrets.usedBy")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
            <tbody>
              {(secrets.data ?? []).map((secret) => (
                <tr key={secret.id}>
                  <td>{secret.name}{secret.description === "" ? null : <span className="detail-line muted">{secret.description}</span>}</td>
                  <td>{secret.allowedOrigins.map((origin) => <code key={origin} className="origin">{origin}</code>)}</td>
                  <td>{secret.usedBy.length === 0 ? <span className="muted">{t("common.nothing")}</span> : secret.usedBy.join(", ")}</td>
                  <td>
                    <div className="row">
                      <button type="button" className="secondary" aria-label={t("settings.secrets.editSecret", { name: secret.name })} onClick={() => { setDraft({ id: secret.id, name: secret.name, description: secret.description, value: "", origins: secret.allowedOrigins.join("\n") }); }}>{t("common.edit")}</button>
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
        <Dialog title={draft.id === undefined ? t("settings.secrets.addTitle") : t("settings.secrets.editTitle", { name: draft.name })} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors}
          onCancel={close} onSubmit={() => { void save(draft); }}
          actions={<><button type="submit">{t("common.save")}</button><button type="button" className="secondary" onClick={close}>{t("common.cancel")}</button></>}>
          <Field id="secret-name" label={t("settings.secrets.name")} required error={errors.fields["name"]}>
            {(control) => <input {...control} type="text" maxLength={128} placeholder={t("settings.secrets.namePlaceholder")} value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }); }} />}
          </Field>
          <Field id="secret-description" label={t("settings.secrets.description")} optional error={errors.fields["description"]}>
            {(control) => <input {...control} type="text" maxLength={500} value={draft.description} onChange={(event) => { setDraft({ ...draft, description: event.target.value }); }} />}
          </Field>
          <Field id="secret-value" label={draft.id === undefined ? t("settings.secrets.value") : t("settings.secrets.newValue")} required={draft.id === undefined} error={errors.fields["value"]}>
            {(control) => <PasswordInput control={control} autoComplete="off" value={draft.value} onChange={(value) => { setDraft({ ...draft, value }); }} />}
          </Field>
          <Field id="secret-origins" label={t("settings.secrets.origins")} required help={t("settings.secrets.originsHelp")} error={errorWithin(errors, "allowedOrigins")}>
            {(control) => <textarea {...control} rows={3} spellCheck={false} placeholder="http://sonarr.lan:8989" value={draft.origins} onChange={(event) => { setDraft({ ...draft, origins: event.target.value }); }} />}
          </Field>
        </Dialog>
      )}
      {deleting === undefined ? null : (
        <ConfirmDialog title={t("settings.secrets.deleteTitle", { name: deleting.name })} message={t("settings.secrets.deleteText")} confirmLabel={t("common.delete")}
          error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/secrets/${deleting.id}`))} />
      )}
    </section>
  );
}
