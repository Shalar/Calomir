/**
 * Purpose: Settings → System → Repositories: the package repositories widgets and themes can be installed from.
 * Responsibilities: List repositories (name, address, what they offer, when they were last checked and whether that
 *                   worked, and whether it's enabled); add one in a dialog (index address and public key, checked by
 *                   the server before it's saved); enable, disable or refresh one; remove one after a confirmation.
 * Public APIs: RepositoriesPage
 * Dependencies: react, react-i18next, ../../api/http, ../use-resource, ../../ui (Dialog, ConfirmDialog, Field,
 *               form-errors)
 * Notes: Adding a repository trusts its key: whatever it signs can be offered for install. Installing happens on the
 *        widget installation and themes pages. Needs settings.manage. A new Calomir lists a suggested repository,
 *        disabled and never contacted until an admin enables it (which checks it like adding it would).
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, getJson, postJson } from "../../api/http.js";
import type { FieldIssue } from "../../api/field-issues.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import { useResource } from "../use-resource.js";

interface RepositoryView {
  readonly id: string;
  readonly url: string;
  readonly name: string;
  readonly maintainer: string | null;
  readonly publicKey: string;
  readonly enabled: boolean;
  /** Null when there's no stored list or it can't be read (refresh it). */
  readonly expiresAt: string | null;
  /** Null if it has never been contacted. */
  readonly checkedAt: string | null;
  readonly lastError: string | null;
  readonly widgets: number;
  readonly themes: number;
}

interface Draft {
  readonly url: string;
  readonly publicKey: string;
}

export function RepositoriesPage(): JSX.Element {
  const { t, i18n } = useTranslation();
  const repositories = useResource(useCallback(() => getJson<RepositoryView[]>("/api/admin/repositories"), []));
  const [draft, setDraft] = useState<Draft | undefined>(undefined);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<RepositoryView | undefined>(undefined);
  const [removeError, setRemoveError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<{ readonly text: string; readonly failed: boolean } | undefined>(undefined);
  const when = (iso: string): string => new Date(iso).toLocaleString(i18n.language);
  const spec: FormSpec = {
    url: { required: t("settings.repositories.urlRequired"), invalid: t("settings.repositories.urlFormat"), invalid_url: t("settings.repositories.urlFormat"), too_long: t("settings.repositories.urlFormat"), duplicate: t("settings.repositories.urlTaken") },
    publicKey: { required: t("settings.repositories.keyRequired"), invalid_format: t("settings.repositories.keyFormat"), invalid: t("settings.repositories.keyFormat") },
  };
  const close = (): void => { setDraft(undefined); setErrors(NO_ERRORS); setRemoving(undefined); setRemoveError(undefined); };

  const add = async (current: Draft): Promise<void> => {
    const missing: FieldIssue[] = [
      ...(current.url.trim() === "" ? [{ path: "url", code: "required" } as const] : []),
      ...(current.publicKey.trim() === "" ? [{ path: "publicKey", code: "required" } as const] : []),
    ];
    if (missing.length > 0) {
      setErrors(formErrors(missing, spec));
      return;
    }
    setBusy(true);
    try {
      const added = await postJson<RepositoryView>("/api/admin/repositories", { url: current.url.trim(), publicKey: current.publicKey.trim() });
      close();
      setNotice({ text: t("settings.repositories.added", { name: added.name }), failed: false });
      await repositories.reload();
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, spec));
    } finally {
      setBusy(false);
    }
  };

  const setEnabled = async (repository: RepositoryView, enabled: boolean): Promise<void> => {
    setBusy(true);
    try {
      await postJson(`/api/admin/repositories/${repository.id}/${enabled ? "enable" : "disable"}`, {});
      setNotice({ text: t(enabled ? "settings.repositories.enabledNotice" : "settings.repositories.disabledNotice", { name: repository.name }), failed: false });
    } catch (caught: unknown) {
      setNotice({ text: errorText(caught), failed: true });
    } finally {
      setBusy(false);
    }
    await repositories.reload();
  };

  const refresh = async (repository: RepositoryView): Promise<void> => {
    try {
      await postJson(`/api/admin/repositories/${repository.id}/refresh`, {});
      setNotice({ text: t("settings.repositories.refreshed", { name: repository.name }), failed: false });
    } catch (caught: unknown) {
      setNotice({ text: errorText(caught), failed: true });
    }
    await repositories.reload();
  };

  return (
    <section className="page">
      <h1>{t("settings.pages.repositories")}</h1>
      <p className="muted">{t("settings.repositories.intro")}</p>
      {repositories.error === undefined ? null : <p className="error" role="alert">{repositories.error}</p>}
      {notice === undefined ? null : <p className={notice.failed ? "error" : "muted"} role={notice.failed ? "alert" : "status"}>{notice.text}</p>}
      <div className="row"><button type="button" onClick={() => { setDraft({ url: "", publicKey: "" }); }}>{t("settings.repositories.add")}</button></div>
      {repositories.data?.length === 0 ? <p className="muted">{t("settings.repositories.none")}</p> : (
        <div className="table-wrap">
          <table className="stack-on-phone">
            <thead><tr><th scope="col">{t("settings.repositories.name")}</th><th scope="col">{t("settings.repositories.offers")}</th><th scope="col">{t("settings.repositories.checked")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
            <tbody>
              {(repositories.data ?? []).map((repository) => (
                <tr key={repository.id}>
                  <td>
                    {repository.name}{repository.enabled ? null : <span className="badge">{t("settings.repositories.disabled")}</span>}
                    <span className="detail-line muted">{repository.maintainer === null ? t("settings.repositories.idOnly", { id: repository.id }) : t("settings.repositories.idBy", { id: repository.id, maintainer: repository.maintainer })}</span>
                    <span className="detail-line muted"><code className="origin">{repository.url}</code></span>
                  </td>
                  <td data-label={t("settings.repositories.offers")}>{repository.enabled ? t("settings.repositories.counts", { widgets: repository.widgets, themes: repository.themes }) : <span className="muted">{t("settings.repositories.offersDisabled")}</span>}</td>
                  <td data-label={t("settings.repositories.checked")}>
                    {repository.checkedAt === null ? t("settings.repositories.notChecked") : when(repository.checkedAt)}
                    {repository.checkedAt === null ? null : repository.lastError === null ? <span className="detail-line muted">{repository.expiresAt === null ? t("errors.repository.bad_index") : t("settings.repositories.validUntil", { date: when(repository.expiresAt) })}</span>
                      : <span className="detail-line error">{t("settings.repositories.lastFailed", { reason: t(`errors.repository.${repository.lastError}`, { defaultValue: repository.lastError }) })}</span>}
                  </td>
                  <td>
                    <div className="row">
                      {repository.enabled ? <>
                        <button type="button" className="secondary" aria-label={t("settings.repositories.refreshOne", { name: repository.name })} onClick={() => { void refresh(repository); }}>{t("settings.repositories.refresh")}</button>
                        <button type="button" className="secondary" disabled={busy} aria-label={t("settings.repositories.disableOne", { name: repository.name })} onClick={() => { void setEnabled(repository, false); }}>{t("settings.repositories.disable")}</button>
                      </> : <button type="button" disabled={busy} aria-label={t("settings.repositories.enableOne", { name: repository.name })} onClick={() => { void setEnabled(repository, true); }}>{t("settings.repositories.enable")}</button>}
                      <button type="button" className="secondary" aria-label={t("settings.repositories.removeOne", { name: repository.name })} onClick={() => { setRemoving(repository); }}>{t("common.delete")}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft === undefined ? null : (
        <Dialog title={t("settings.repositories.addTitle")} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors} onCancel={close} onSubmit={() => { void add(draft); }}
          actions={<><button type="submit" disabled={busy}>{busy ? t("settings.repositories.checking") : t("settings.repositories.addButton")}</button><button type="button" className="secondary" onClick={close}>{t("common.cancel")}</button></>}>
          <p className="muted">{t("settings.repositories.trust")}</p>
          <Field id="repository-url" label={t("settings.repositories.url")} required help={t("settings.repositories.urlHelp")} error={errors.fields["url"]}>
            {(control) => <input {...control} type="url" inputMode="url" spellCheck={false} maxLength={500} placeholder="https://example.github.io/widgets/index.json" value={draft.url} onChange={(event) => { setDraft({ ...draft, url: event.target.value }); }} />}
          </Field>
          <Field id="repository-key" label={t("settings.repositories.key")} required help={t("settings.repositories.keyHelp")} error={errors.fields["publicKey"]}>
            {(control) => <input {...control} type="text" spellCheck={false} autoCapitalize="none" maxLength={100} placeholder={t("settings.repositories.keyPlaceholder")} value={draft.publicKey} onChange={(event) => { setDraft({ ...draft, publicKey: event.target.value }); }} />}
          </Field>
        </Dialog>
      )}
      {removing === undefined ? null : (
        <ConfirmDialog title={t("settings.repositories.removeTitle", { name: removing.name })} message={t("settings.repositories.removeText")} confirmLabel={t("common.delete")}
          error={removeError} onCancel={close} onConfirm={async () => {
            const failed = await repositories.attempt(() => deleteJson(`/api/admin/repositories/${removing.id}`));
            setRemoveError(failed);
            if (failed === undefined) {
              close();
            }
            return failed === undefined;
          }} />
      )}
    </section>
  );
}
