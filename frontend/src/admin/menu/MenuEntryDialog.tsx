/**
 * Purpose: The add/edit dialog for one menu entry.
 * Responsibilities: Edit a folder's label, icon and enabled flag, or an item's label, icon, URL, how it opens, folder,
 *                   enabled flag, allowed groups and denied groups; show and re-run the framing check.
 * Public APIs: MenuEntryDialog, EntryDraft, draftFor
 * Dependencies: react, ../../app/types, ./GroupPicker, ./IconField
 * Notes: New items allow Administrators by default (as in V2), so a new item never shows to everyone by
 *        accident. Denied groups win over allowed ones. The dialog only collects input; MenuEditor saves.
 */
import { useState, type JSX } from "react";
import type { AdminMenuEntry, FrameStatus, GroupSummary, MenuOpenMode } from "../../app/types.js";
import { GroupPicker } from "./GroupPicker.js";
import { IconField } from "./IconField.js";

export interface EntryDraft {
  readonly id: string | undefined;
  readonly kind: "folder" | "item";
  readonly version: number;
  readonly label: string;
  readonly icon: string;
  readonly url: string;
  readonly openMode: MenuOpenMode;
  readonly parentId: string | null;
  readonly enabled: boolean;
  readonly allowGroups: readonly string[];
  readonly denyGroups: readonly string[];
  readonly frameStatus: FrameStatus | null;
}

export function draftFor(entry: AdminMenuEntry | undefined, kind: "folder" | "item", groups: readonly GroupSummary[]): EntryDraft {
  if (entry !== undefined) {
    return { id: entry.id, kind: entry.kind, version: entry.version, label: entry.label, icon: entry.icon ?? "", url: entry.url ?? "", openMode: entry.openMode, parentId: entry.parentId, enabled: entry.enabled, allowGroups: entry.allowGroups, denyGroups: entry.denyGroups, frameStatus: entry.frameStatus };
  }
  const admins = groups.find((group) => group.key === "administrators");
  return { id: undefined, kind, version: 0, label: "", icon: "", url: "", openMode: "frame", parentId: null, enabled: true, allowGroups: admins === undefined ? [] : [admins.id], denyGroups: [], frameStatus: null };
}

const FRAME_TEXT: Record<FrameStatus, string> = {
  allowed: "The site allows being shown inside the dashboard.",
  blocked: "The site refuses to be shown inside the dashboard. Users get a button to open it in a new tab.",
  unknown: "The server couldn't reach the site to check. It will open in a frame; if it stays blank, open it in a new tab.",
};

interface DialogProps {
  readonly initial: EntryDraft;
  readonly groups: readonly GroupSummary[];
  readonly folders: readonly AdminMenuEntry[];
  readonly error: string | undefined;
  readonly onSave: (draft: EntryDraft) => void;
  readonly onCancel: () => void;
  readonly onCheckFraming: (() => Promise<FrameStatus | undefined>) | undefined;
}

export function MenuEntryDialog(props: DialogProps): JSX.Element {
  const [draft, setDraft] = useState<EntryDraft>(props.initial);
  const isItem = draft.kind === "item";
  const noun = isItem ? "item" : "folder";
  const valid = draft.label.trim() !== "" && (!isItem || /^https?:\/\/\S+$/i.test(draft.url.trim()));
  const update = (change: Partial<EntryDraft>): void => { setDraft({ ...draft, ...change }); };
  return (
    <div className="overlay">
      <form className="card dialog" role="dialog" aria-modal="true" aria-labelledby="menu-entry-title"
        onSubmit={(event) => { event.preventDefault(); if (valid) { props.onSave({ ...draft, label: draft.label.trim(), url: draft.url.trim() }); } }}>
        <h2 id="menu-entry-title">{draft.id === undefined ? `Add ${noun}` : `Edit ${noun}`}</h2>
        {props.error === undefined ? null : <p className="error" role="alert">{props.error}</p>}
        <label htmlFor="entry-label">Name</label>
        <input id="entry-label" type="text" value={draft.label} maxLength={128} onChange={(event) => { update({ label: event.target.value }); }} />
        <IconField value={draft.icon} url={draft.url} onChange={(icon) => { update({ icon }); }} />
        {isItem ? (
          <>
            <label htmlFor="entry-url">Address (URL)</label>
            <input id="entry-url" type="text" inputMode="url" placeholder="https://app.example.com/" value={draft.url} onChange={(event) => { update({ url: event.target.value }); }} />
            <fieldset className="choice">
              <legend>Opens</legend>
              <label className="inline"><input type="radio" name="open-mode" checked={draft.openMode === "frame"} onChange={() => { update({ openMode: "frame" }); }} /> Inside the dashboard</label>
              <label className="inline"><input type="radio" name="open-mode" checked={draft.openMode === "tab"} onChange={() => { update({ openMode: "tab" }); }} /> In a new tab</label>
            </fieldset>
            <label htmlFor="entry-folder">Folder</label>
            <select id="entry-folder" value={draft.parentId ?? ""} onChange={(event) => { update({ parentId: event.target.value === "" ? null : event.target.value }); }}>
              <option value="">No folder (top level)</option>
              {props.folders.map((folder) => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
            </select>
          </>
        ) : null}
        <div><label className="inline"><input type="checkbox" checked={draft.enabled} onChange={(event) => { update({ enabled: event.target.checked }); }} /> Enabled</label></div>
        {isItem ? (
          <>
            <div className="picker-pair">
              <GroupPicker label="Allowed groups" groups={props.groups} selected={draft.allowGroups} onChange={(allowGroups) => { update({ allowGroups }); }} />
              <GroupPicker label="Denied groups" groups={props.groups} selected={draft.denyGroups} onChange={(denyGroups) => { update({ denyGroups }); }} />
            </div>
            <p className="muted">Members of any allowed group see this item, unless they're also in a denied group. Guest means signed-out visitors only.</p>
            <p className="warning">Hiding an item only removes it from the menu. Anyone who knows the address can still open it, so protect the service itself.</p>
            {draft.id !== undefined && draft.openMode === "frame" ? (
              <div className="row">
                <span className="muted">{draft.frameStatus === null ? "Not checked yet." : FRAME_TEXT[draft.frameStatus]}</span>
                {props.onCheckFraming === undefined ? null : (
                  <button type="button" className="secondary" onClick={() => {
                    void props.onCheckFraming?.().then((frameStatus) => { if (frameStatus !== undefined) { setDraft((current) => ({ ...current, frameStatus })); } });
                  }}>Check again</button>
                )}
              </div>
            ) : null}
          </>
        ) : <p className="muted">A folder shows to a user when it holds at least one item they can see.</p>}
        <div className="row dialog-actions">
          <button type="submit" disabled={!valid}>Save</button>
          <button type="button" className="secondary" onClick={props.onCancel}>Cancel</button>
        </div>
      </form>
    </div>
  );
}
