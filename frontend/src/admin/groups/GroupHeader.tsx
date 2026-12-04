/**
 * Purpose: The top of a group's detail pane.
 * Responsibilities: Show the group's name, key and description; rename it or change its description in a dialog;
 *                   delete it after a confirmation (not built-in groups); explain what the built-in groups are.
 * Public APIs: GroupHeader
 * Dependencies: react, react-i18next, ../../app/types, ../../ui (Dialog, ConfirmDialog, Field)
 * Notes: The key never changes: it's the group's stable id. Deleting is offered only when the viewer holds every
 *        permission the group carries; the server checks that too.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary } from "../../app/types.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { startPreview } from "../../app/preview.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";

interface Props {
  readonly group: GroupSummary;
  readonly canDelete: boolean;
  /** Each resolves to an error message, or undefined when it worked. */
  readonly onRename: (name: string, description: string) => Promise<string | undefined>;
  readonly onDelete: () => Promise<string | undefined>;
}

export function GroupHeader(props: Props): JSX.Element {
  const { t } = useTranslation();
  const { group } = props;
  const [open, setOpen] = useState<"rename" | "delete" | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? "");
  const close = (): void => { setOpen(undefined); setError(undefined); };
  const [previewError, setPreviewError] = useState<string | undefined>(undefined);
  const startRename = (): void => { setName(group.name); setDescription(group.description ?? ""); setOpen("rename"); };
  return (
    <header className="group-header">
      <div className="group-title">
        <div>
          <h2>{group.name} {group.builtin ? <span className="badge">{t("settings.groups.builtIn")}</span> : null}</h2>
          <p className="muted"><code>{group.key}</code>{group.description === null || group.description === "" ? "" : ` · ${group.description}`}</p>
        </div>
        <div className="row">
          <button type="button" className="secondary" onClick={() => {
            setError(undefined);
            void startPreview(group.key === "guest" ? { kind: "guest" } : { kind: "group", id: group.id }).then(setPreviewError);
          }}>{group.key === "guest" ? t("preview.seeAsVisitor") : t("preview.seeAsGroup")}</button>
          <button type="button" className="secondary" onClick={startRename}>{t("settings.groups.rename")}</button>
          {group.builtin || !props.canDelete ? null : <button type="button" className="secondary" onClick={() => { setOpen("delete"); }}>{t("settings.groups.delete")}</button>}
        </div>
      </div>
      {previewError === undefined ? null : <p className="error" role="alert">{previewError}</p>}
      {group.key === "guest" ? <p className="info">{t("settings.groups.guestInfo")}</p> : null}
      {group.key === "administrators" ? <p className="info">{t("settings.groups.adminInfo")}</p> : null}
      {open === "rename" ? (
        <Dialog title={t("settings.groups.renameTitle", { name: group.name })} error={error} onCancel={close}
          onSubmit={() => { if (name.trim() !== "") { void props.onRename(name.trim(), description.trim()).then((failed) => { if (failed === undefined) { close(); } else { setError(failed); } }); } }}
          actions={<><button type="submit" disabled={name.trim() === ""}>{t("common.save")}</button><button type="button" className="secondary" onClick={close}>{t("common.cancel")}</button></>}>
          <Field id="group-name" label={t("settings.groups.name")} required>
            {(control) => <input {...control} type="text" value={name} maxLength={128} onChange={(event) => { setName(event.target.value); }} />}
          </Field>
          <Field id="group-description" label={t("settings.groups.description")} optional>
            {(control) => <input {...control} type="text" value={description} maxLength={512} onChange={(event) => { setDescription(event.target.value); }} />}
          </Field>
        </Dialog>
      ) : null}
      {open === "delete" ? (
        <ConfirmDialog title={t("settings.groups.deleteTitle", { name: group.name })} message={t("settings.groups.deleteText")} confirmLabel={t("common.delete")} error={error}
          onCancel={close} onConfirm={async () => {
            const failed = await props.onDelete();
            setError(failed);
            if (failed === undefined) {
              setOpen(undefined);
            }
            return failed === undefined;
          }} />
      ) : null}
    </header>
  );
}
