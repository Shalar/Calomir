/**
 * Purpose: Settings → Widgets → Secrets: the API keys Calomir holds for widgets.
 * Responsibilities: List secrets (name, description, allowed addresses, which widgets use them); add and edit one in a
 *                   dialog (its value changes only if a new one is typed); delete one that nothing uses, after a
 *                   confirmation.
 * Public APIs: SecretsPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../ui (Dialog, ConfirmDialog, PasswordInput)
 * Notes: Values are write-only: the server never sends them back, so the form can't show them. A widget can send a
 *        secret only to the addresses listed here, whoever configures the widget. Needs secrets.manage.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, postJson, putJson } from "../api/http.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { Dialog } from "../ui/Dialog.js";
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
  const close = (): void => { setDraft(undefined); setDeleting(undefined); setError(undefined); };
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    const failed = await secrets.attempt(work);
    setError(failed);
    if (failed === undefined) {
      setDraft(undefined);
      setDeleting(undefined);
    }
    return failed === undefined;
  };
  const save = (current: Draft): void => {
    const allowedOrigins = current.origins.split(/\s+/).filter((origin) => origin !== "");
    const body = { name: current.name.trim(), description: current.description.trim(), allowedOrigins, ...(current.value === "" ? {} : { value: current.value }) };
    void run(() => (current.id === undefined ? postJson("/api/admin/secrets", body) : putJson(`/api/admin/secrets/${current.id}`, body)));
  };
  const valid = draft !== undefined && draft.name.trim() !== "" && draft.origins.trim() !== "" && (draft.id !== undefined || draft.value !== "");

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
        <Dialog title={draft.id === undefined ? t("settings.secrets.addTitle") : t("settings.secrets.editTitle", { name: draft.name })} error={error} onCancel={close}
          onSubmit={() => { if (valid) { save(draft); } }}
          actions={<><button type="submit" disabled={!valid}>{t("common.save")}</button><button type="button" className="secondary" onClick={close}>{t("common.cancel")}</button></>}>
          <label htmlFor="secret-name">{t("settings.secrets.name")}</label>
          <input id="secret-name" type="text" maxLength={128} placeholder={t("settings.secrets.namePlaceholder")} value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }); }} />
          <label htmlFor="secret-description">{t("common.optional", { label: t("settings.secrets.description") })}</label>
          <input id="secret-description" type="text" maxLength={500} value={draft.description} onChange={(event) => { setDraft({ ...draft, description: event.target.value }); }} />
          <label htmlFor="secret-value">{draft.id === undefined ? t("settings.secrets.value") : t("settings.secrets.newValue")}</label>
          <PasswordInput id="secret-value" autoComplete="off" value={draft.value} onChange={(value) => { setDraft({ ...draft, value }); }} />
          <label htmlFor="secret-origins">{t("settings.secrets.origins")}</label>
          <textarea id="secret-origins" rows={3} spellCheck={false} placeholder="http://sonarr.lan:8989" value={draft.origins} onChange={(event) => { setDraft({ ...draft, origins: event.target.value }); }} />
          <p className="muted">{t("settings.secrets.originsHelp")}</p>
        </Dialog>
      )}
      {deleting === undefined ? null : (
        <ConfirmDialog title={t("settings.secrets.deleteTitle", { name: deleting.name })} message={t("settings.secrets.deleteText")} confirmLabel={t("common.delete")}
          error={error} onCancel={close} onConfirm={() => run(() => deleteJson(`/api/admin/secrets/${deleting.id}`))} />
      )}
    </section>
  );
}
