/**
 * Purpose: The add/edit dialog for one menu entry.
 * Responsibilities: Edit a folder's label, icon and enabled flag, or an item's label, icon, URL, how it opens, folder,
 *                   enabled flag, allowed groups and denied groups; show and re-run the framing check.
 * Public APIs: MenuEntryDialog, EntryDraft, draftFor, entrySpec
 * Dependencies: react, react-i18next, ../../app/types, ../../ui/Dialog, ../../ui/Field, ../../ui/form-errors,
 *               ./GroupPicker, ./IconField
 * Notes: New items allow Administrators by default (as in V2), so a new item never shows to everyone by
 *        accident. Denied groups win over allowed ones. The dialog only collects input; MenuEditor saves and
 *        hands back the server's refusal (field errors per entrySpec), shown next to each field.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { FieldIssue } from "../../api/field-issues.js";
import type { AdminMenuEntry, FrameStatus, GroupName, MenuOpenMode, PersonName } from "../../app/types.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { formErrors, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import { GroupPicker } from "./GroupPicker.js";
import { IconField } from "./IconField.js";

export interface EntryDraft {
  readonly id: string | undefined;
  readonly kind: "folder" | "item";
  readonly version: number;
  readonly label: string;
  readonly icon: string;
  readonly url: string;
  /** "" when there's none. */
  readonly pingUrl: string;
  readonly openMode: MenuOpenMode;
  readonly parentId: string | null;
  readonly enabled: boolean;
  readonly allowGroups: readonly string[];
  readonly denyGroups: readonly string[];
  readonly allowUsers: readonly string[];
  readonly denyUsers: readonly string[];
  readonly frameStatus: FrameStatus | null;
}

export function draftFor(entry: AdminMenuEntry | undefined, kind: "folder" | "item", groups: readonly GroupName[]): EntryDraft {
  if (entry !== undefined) {
    return { id: entry.id, kind: entry.kind, version: entry.version, label: entry.label, icon: entry.icon ?? "", url: entry.url ?? "", pingUrl: entry.pingUrl ?? "", openMode: entry.openMode, parentId: entry.parentId, enabled: entry.enabled, allowGroups: entry.allowGroups, denyGroups: entry.denyGroups, allowUsers: entry.allowUsers, denyUsers: entry.denyUsers, frameStatus: entry.frameStatus };
  }
  const admins = groups.find((group) => group.key === "administrators");
  return { id: undefined, kind, version: 0, label: "", icon: "", url: "", pingUrl: "", openMode: "frame", parentId: null, enabled: true, allowGroups: admins === undefined ? [] : [admins.id], denyGroups: [], allowUsers: [], denyUsers: [], frameStatus: null };
}

/** The dialog's fields and their wording, for the server's refusals (MenuEditor uses it too). */
export function entrySpec(t: TFunction): FormSpec {
  return {
    label: { required: t("settings.menu.nameRequired") },
    url: { required: t("settings.menu.urlRequired"), invalid_url: t("settings.menu.urlFormat") },
    pingUrl: { invalid_url: t("settings.menu.pingUrlFormat"), invalid: t("settings.menu.pingUrlFormat") },
    icon: {},
  };
}

/** Empty required fields and an address that can't be an http(s) URL, as the server would report them. */
function missingFields(draft: EntryDraft): FieldIssue[] {
  const issues: FieldIssue[] = draft.label.trim() === "" ? [{ path: "label", code: "required" }] : [];
  if (draft.kind === "item") {
    const url = draft.url.trim();
    if (url === "") {
      issues.push({ path: "url", code: "required" });
    } else if (!/^https?:\/\/\S+$/i.test(url)) {
      issues.push({ path: "url", code: "invalid_url" });
    }
    const ping = draft.pingUrl.trim();
    if (ping !== "" && !/^https?:\/\/\S+$/i.test(ping)) {
      issues.push({ path: "pingUrl", code: "invalid_url" });
    }
  }
  return issues;
}

interface DialogProps {
  readonly initial: EntryDraft;
  readonly groups: readonly GroupName[];
  readonly people: readonly PersonName[];
  /** The instance's own icons, for the icon picker. */
  readonly customIcons: readonly string[];
  readonly folders: readonly AdminMenuEntry[];
  /** The last save's refusal, from MenuEditor (a new object each time). */
  readonly errors: FormErrors;
  readonly onSave: (draft: EntryDraft) => void;
  readonly onCancel: () => void;
  readonly onCheckFraming: (() => Promise<FrameStatus | undefined>) | undefined;
}

export function MenuEntryDialog(props: DialogProps): JSX.Element {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<EntryDraft>(props.initial);
  // The dialog's own check before saving; cleared when a save is sent, so the server's answer shows instead.
  const [local, setLocal] = useState<FormErrors | undefined>(undefined);
  const errors = local ?? props.errors;
  const isItem = draft.kind === "item";
  const submit = (): void => {
    const missing = missingFields(draft);
    if (missing.length > 0) {
      setLocal(formErrors(missing, entrySpec(t)));
      return;
    }
    setLocal(undefined);
    props.onSave({ ...draft, label: draft.label.trim(), url: draft.url.trim(), pingUrl: draft.pingUrl.trim() });
  };
  const update = (change: Partial<EntryDraft>): void => { setDraft({ ...draft, ...change }); };
  const title = draft.id === undefined ? t(isItem ? "settings.menu.addItem" : "settings.menu.addFolder") : t(isItem ? "settings.menu.editItem" : "settings.menu.editFolder");
  return (
    <Dialog title={title} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors} onCancel={props.onCancel} onSubmit={submit}
      actions={<><button type="submit">{t("common.save")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <Field id="entry-label" label={t("settings.menu.name")} required error={errors.fields["label"]}>
        {(control) => <input {...control} type="text" value={draft.label} maxLength={128} onChange={(event) => { update({ label: event.target.value }); }} />}
      </Field>
      <IconField value={draft.icon} url={draft.url} customIcons={props.customIcons} onChange={(icon) => { update({ icon }); }} />
      {isItem ? (
        <>
          <Field id="entry-url" label={t("settings.menu.url")} required error={errors.fields["url"]}>
            {(control) => <input {...control} type="text" inputMode="url" placeholder="https://app.example.com/" value={draft.url} onChange={(event) => { update({ url: event.target.value }); }} />}
          </Field>
          <Field id="entry-ping-url" label={t("settings.menu.pingUrl")} optional help={t("settings.menu.pingUrlHelp")} error={errors.fields["pingUrl"]}>
            {(control) => <input {...control} type="text" inputMode="url" placeholder="http://sonarr:8989/" value={draft.pingUrl} onChange={(event) => { update({ pingUrl: event.target.value }); }} />}
          </Field>
          <fieldset className="choice">
            <legend>{t("settings.menu.opens")}</legend>
            <label className="inline"><input type="radio" name="open-mode" checked={draft.openMode === "frame"} onChange={() => { update({ openMode: "frame" }); }} /> {t("settings.menu.inside")}</label>
            <label className="inline"><input type="radio" name="open-mode" checked={draft.openMode === "tab"} onChange={() => { update({ openMode: "tab" }); }} /> {t("settings.menu.inTab")}</label>
          </fieldset>
          <Field id="entry-folder" label={t("settings.menu.folder")}>
            {(control) => (
              <select {...control} value={draft.parentId ?? ""} onChange={(event) => { update({ parentId: event.target.value === "" ? null : event.target.value }); }}>
                <option value="">{t("settings.menu.noFolder")}</option>
                {props.folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
              </select>
            )}
          </Field>
        </>
      ) : null}
      <div><label className="inline"><input type="checkbox" checked={draft.enabled} onChange={(event) => { update({ enabled: event.target.checked }); }} /> {t("settings.menu.enabled")}</label></div>
      {isItem ? (
        <>
          <div className="picker-pair">
            <GroupPicker label={t("settings.menu.allowedGroups")} groups={props.groups} selected={draft.allowGroups} onChange={(allowGroups) => { update({ allowGroups }); }}
              people={props.people} selectedPeople={draft.allowUsers} onPeopleChange={(allowUsers) => { update({ allowUsers }); }} />
            <GroupPicker label={t("settings.menu.deniedGroups")} groups={props.groups} selected={draft.denyGroups} onChange={(denyGroups) => { update({ denyGroups }); }}
              people={props.people} selectedPeople={draft.denyUsers} onPeopleChange={(denyUsers) => { update({ denyUsers }); }} />
          </div>
          <p className="muted">{t("settings.menu.groupsHelp")}</p>
          <p className="warning">{t("settings.menu.hidingWarning")}</p>
          {draft.id !== undefined && draft.openMode === "frame" ? (
            <div className="row">
              <span className="muted">{draft.frameStatus === null ? t("settings.menu.notChecked") : t(`settings.menu.frame.${draft.frameStatus}`)}</span>
              {props.onCheckFraming === undefined ? null : (
                <button type="button" className="secondary" onClick={() => {
                  void props.onCheckFraming?.().then((frameStatus) => { if (frameStatus !== undefined) { setDraft((current) => ({ ...current, frameStatus })); } });
                }}>{t("settings.menu.checkAgain")}</button>
              )}
            </div>
          ) : null}
        </>
      ) : <p className="muted">{t("settings.menu.folderHelp")}</p>}
    </Dialog>
  );
}
