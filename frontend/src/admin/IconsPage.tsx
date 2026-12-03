/**
 * Purpose: Settings → Appearance → Icons: the instance's own icons, used as `custom:<name>`.
 * Responsibilities: Upload an icon (SVG, PNG, WebP, JPEG, GIF or ICO, up to 1 MB; the name is suggested from the file
 *                   name); show each with a preview, its `custom:<name>` string (with a copy button) and where it's
 *                   used; replace its file, rename it (optionally updating the entries that use it), delete it after a
 *                   confirmation that names those entries.
 * Public APIs: IconsPage
 * Dependencies: react, react-i18next, ../api/http, ../ui (Dialog, ConfirmDialog, Field, use-form-errors), ./use-resource
 * Notes: Needs icons.manage. Files are sent as base64 in JSON; the server checks their bytes, never the file name.
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, postJson, putJson } from "../api/http.js";
import { ConfirmDialog } from "../ui/ConfirmDialog.js";
import { Dialog } from "../ui/Dialog.js";
import { Field } from "../ui/Field.js";
import { NO_ERRORS } from "../ui/form-errors.js";
import { useFormErrors, type Failure } from "../ui/use-form-errors.js";
import { useResource } from "./use-resource.js";

interface IconView {
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  readonly updatedAt: string;
  readonly usedBy: readonly { readonly id: string; readonly label: string }[];
  readonly logo: boolean;
}

/** The file's bytes as base64 (without the data: prefix). */
async function base64Of(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (): void => { resolve(typeof reader.result === "string" ? reader.result : ""); };
    reader.onerror = (): void => { reject(new Error("read failed")); };
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(",") + 1);
}

const suggestName = (fileName: string): string => fileName.replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);

type Open = { readonly kind: "rename"; readonly icon: IconView } | { readonly kind: "delete"; readonly icon: IconView };

export function IconsPage(): JSX.Element {
  const { t } = useTranslation();
  const icons = useResource(useCallback(() => getJson<IconView[]>("/api/admin/icons"), []));
  const [file, setFile] = useState<File | undefined>(undefined);
  const [name, setName] = useState("");
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState<Open | undefined>(undefined);
  const [version, setVersion] = useState(0);
  const { errors, check } = useFormErrors({ name: { required: t("settings.icons.nameRequired"), invalid_format: t("settings.icons.nameFormat"), duplicate: t("settings.icons.nameTaken") }, data: {} }, failure);
  const upload = async (): Promise<void> => {
    if (!check([...(file === undefined ? [{ path: "data", code: "required" } as const] : []), ...(name.trim() === "" ? [{ path: "name", code: "required" } as const] : [])]) || file === undefined) {
      return;
    }
    const failed = await icons.tryRun(async () => postJson("/api/admin/icons", { name: name.trim(), data: await base64Of(file) }));
    setFailure(failed);
    if (failed === undefined) {
      setNotice(t("settings.icons.uploaded", { name: name.trim() }));
      setFile(undefined);
      setName("");
    }
  };
  const replace = async (icon: IconView, replacement: File): Promise<void> => {
    const failed = await icons.tryRun(async () => putJson(`/api/admin/icons/${icon.name}`, { data: await base64Of(replacement) }));
    setNotice(failed === undefined ? t("settings.icons.replaced", { name: icon.name }) : undefined);
    setFailure(failed);
    setVersion((current) => current + 1);
  };
  return (
    <section className="page">
      <h1>{t("settings.pages.icons")}</h1>
      <p className="muted">{t("settings.icons.intro")}</p>
      {icons.error === undefined ? null : <p className="error" role="alert">{icons.error}</p>}
      <form className="card wide" onSubmit={(event) => { event.preventDefault(); void upload(); }}>
        <h2>{t("settings.icons.upload")}</h2>
        {errors.general === undefined ? null : <p className="error" role="alert">{errors.general}</p>}
        {notice === undefined ? null : <p className="muted" role="status">{notice}</p>}
        <Field id="icon-file" label={t("settings.icons.file")} required help={t("settings.icons.fileHelp")} error={errors.fields["data"]}>
          {(control) => <input {...control} type="file" accept=".svg,.png,.webp,.jpg,.jpeg,.gif,.ico,image/*" onChange={(event) => {
            const chosen = event.target.files?.[0];
            setFile(chosen);
            if (chosen !== undefined && name === "") {
              setName(suggestName(chosen.name));
            }
          }} />}
        </Field>
        <Field id="icon-name" label={t("settings.icons.name")} required help={t("settings.icons.nameHelp")} error={errors.fields["name"]}>
          {(control) => <input {...control} type="text" maxLength={64} value={name} onChange={(event) => { setName(event.target.value); }} />}
        </Field>
        <button type="submit">{t("settings.icons.uploadButton")}</button>
      </form>
      {icons.data?.length === 0 ? <p className="muted">{t("settings.icons.none")}</p> : (
        <ul className="icon-grid">
          {(icons.data ?? []).map((icon) => (
            <li key={icon.name} className="card icon-card" aria-label={icon.name}>
              <img src={`/api/icons/custom/${icon.name}?v=${String(version)}`} alt="" width={48} height={48} />
              <strong>{icon.name}</strong>
              <span className="row">
                <code>{`custom:${icon.name}`}</code>
                <button type="button" className="secondary small" aria-label={t("settings.icons.copyFor", { name: icon.name })}
                  onClick={() => { void navigator.clipboard.writeText(`custom:${icon.name}`).then(() => { setNotice(t("settings.icons.copied")); }, () => undefined); }}>{t("settings.icons.copy")}</button>
              </span>
              <span className="muted">{icon.usedBy.length === 0 && !icon.logo ? t("settings.icons.unused")
                : t("settings.icons.usedBy", { names: [...icon.usedBy.map((entry) => entry.label), ...(icon.logo ? [t("settings.icons.logo")] : [])].join(", ") })}</span>
              <span className="row">
                <label className="button secondary small">
                  {t("settings.icons.replace")}
                  <input type="file" className="sr-only" accept=".svg,.png,.webp,.jpg,.jpeg,.gif,.ico,image/*" aria-label={t("settings.icons.replaceFor", { name: icon.name })}
                    onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen !== undefined) { void replace(icon, chosen); } }} />
                </label>
                <button type="button" className="secondary small" onClick={() => { setOpen({ kind: "rename", icon }); }}>{t("settings.icons.rename")}</button>
                <button type="button" className="secondary small" aria-label={t("settings.icons.deleteFor", { name: icon.name })} onClick={() => { setOpen({ kind: "delete", icon }); }}>{t("common.delete")}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {open?.kind === "rename" ? <RenameDialog icon={open.icon} onDone={(message) => { setOpen(undefined); if (message !== undefined) { setNotice(message); void icons.reload(); } }} /> : null}
      {open?.kind === "delete" ? (
        <ConfirmDialog title={t("settings.icons.deleteTitle", { name: open.icon.name })}
          message={open.icon.usedBy.length === 0 ? t("settings.icons.deleteText") : t("settings.icons.deleteUsed", { names: open.icon.usedBy.map((entry) => entry.label).join(", ") })}
          confirmLabel={t("common.delete")} onCancel={() => { setOpen(undefined); }}
          onConfirm={async () => {
            const failed = await icons.tryRun(() => deleteJson(`/api/admin/icons/${open.icon.name}`));
            setOpen(undefined);
            return failed === undefined;
          }} />
      ) : null}
    </section>
  );
}

function RenameDialog(props: { readonly icon: IconView; readonly onDone: (message: string | undefined) => void }): JSX.Element {
  const { t } = useTranslation();
  const [name, setName] = useState(props.icon.name);
  const [updateEntries, setUpdateEntries] = useState(true);
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const { errors, check } = useFormErrors({ name: { required: t("settings.icons.nameRequired"), invalid_format: t("settings.icons.nameFormat"), duplicate: t("settings.icons.nameTaken") } }, failure);
  const submit = async (): Promise<void> => {
    if (!check(name.trim() === "" ? [{ path: "name", code: "required" }] : [])) {
      return;
    }
    try {
      const result = await postJson<{ updated: number }>(`/api/admin/icons/${props.icon.name}/rename`, { name: name.trim(), updateEntries });
      props.onDone(t("settings.icons.renamed", { name: name.trim(), count: result.updated }));
    } catch (caught: unknown) {
      setFailure({ caught });
    }
  };
  return (
    <Dialog title={t("settings.icons.renameTitle", { name: props.icon.name })} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors}
      onCancel={() => { props.onDone(undefined); }} onSubmit={() => { void submit(); }}
      actions={<><button type="submit">{t("settings.icons.rename")}</button><button type="button" className="secondary" onClick={() => { props.onDone(undefined); }}>{t("common.cancel")}</button></>}>
      <Field id="icon-new-name" label={t("settings.icons.name")} required error={errors.fields["name"]}>
        {(control) => <input {...control} type="text" maxLength={64} value={name} onChange={(event) => { setName(event.target.value); }} />}
      </Field>
      {props.icon.usedBy.length === 0 && !props.icon.logo ? null : (
        <label className="inline"><input type="checkbox" checked={updateEntries} onChange={(event) => { setUpdateEntries(event.target.checked); }} /> {t("settings.icons.updateEntries")}</label>
      )}
    </Dialog>
  );
}
