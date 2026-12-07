/**
 * Purpose: The draggable rows of the menu editor.
 * Responsibilities: A sortable row per entry (drag handle, name, badges, who can see it, an on/off switch that
 *                   saves at once, edit and delete with confirmation) and a folder block holding its own sortable
 *                   list plus a drop zone.
 * Public APIs: EntryRow, FolderBlock, dropZoneId, DropHint, RowActions
 * Dependencies: react, @dnd-kit/core, @dnd-kit/sortable, ../../app/types, ../../shell/EntryGlyph, ../../ui/Switch
 * Notes: The drag handle is a real button, so keyboard users can pick up an entry with Space and move it
 *        with the arrow keys (dnd-kit's keyboard sensor).
 */
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, type SortingStrategy } from "@dnd-kit/sortable";
import type { JSX, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { AdminMenuEntry } from "../../app/types.js";
import { EntryGlyph } from "../../shell/EntryGlyph.js";
import { Switch } from "../../ui/Switch.js";

export const dropZoneId = (folderId: string): string => `drop:${folderId}`;

/** Where a dragged entry would land, shown as a line before/after a row or a highlighted folder. */
export interface DropHint {
  readonly overId: string;
  readonly container: string;
  readonly index: number;
  readonly side: "before" | "after" | "inside";
}

const STAY_PUT: SortingStrategy = () => null;

function hintClass(id: string, hint: DropHint | undefined): string {
  return hint?.overId === id && hint.side !== "inside" ? ` drop-${hint.side}` : "";
}

export interface RowActions {
  readonly groupName: (id: string) => string;
  readonly personName: (id: string) => string;
  readonly onEdit: (entry: AdminMenuEntry) => void;
  readonly onDelete: (entry: AdminMenuEntry) => void;
  /** Turns the entry on or off at once (saved with its version). */
  readonly onToggle: (entry: AdminMenuEntry, enabled: boolean) => void;
  /** The entry whose switch is being saved, if any. */
  readonly toggling: string | undefined;
}

function useSortableRow(id: string): { setNodeRef: (node: HTMLElement | null) => void; handle: Record<string, unknown>; dragging: boolean } {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({ id });
  return { setNodeRef, handle: { ...attributes, ...listeners }, dragging: isDragging };
}

function Summary(props: { readonly entry: AdminMenuEntry; readonly actions: RowActions }): JSX.Element {
  const { t } = useTranslation();
  const { entry, actions } = props;
  if (entry.kind === "folder") {
    return <span className="muted">{t("settings.menu.folderSummary")}</span>;
  }
  const allowed = [...entry.allowGroups.map(actions.groupName), ...entry.allowUsers.map(actions.personName)];
  const denied = [...entry.denyGroups.map(actions.groupName), ...entry.denyUsers.map(actions.personName)];
  return (
    <span className="muted">
      {allowed.length === 0 ? t("settings.menu.nobody") : t("settings.menu.allowed", { groups: allowed.join(", ") })}
      {denied.length === 0 ? "" : ` · ${t("settings.menu.denied", { groups: denied.join(", ") })}`}
    </span>
  );
}

function RowBody(props: { readonly entry: AdminMenuEntry; readonly actions: RowActions; readonly handle: Record<string, unknown> }): JSX.Element {
  const { t } = useTranslation();
  const { entry, actions } = props;
  return (
    <div className="menu-row-body">
      <button type="button" className="drag-handle" aria-label={t("settings.menu.drag", { name: entry.label })} {...props.handle}>⠿</button>
      <EntryGlyph label={entry.label} icon={entry.icon} url={entry.url} />
      <div className="menu-row-text">
        <strong>{entry.label}</strong>
        {entry.enabled ? null : <span className="badge">{t("settings.menu.off")}</span>}
        {entry.kind === "item" && entry.openMode === "tab" ? <span className="badge">{t("settings.menu.newTab")}</span> : null}
        {entry.frameStatus === "blocked" && entry.openMode === "frame" ? <span className="badge warn">{t("settings.menu.cantFrame")}</span> : null}
        <br />
        <Summary entry={entry} actions={actions} />
      </div>
      <div className="row">
        <Switch checked={entry.enabled} label={t("settings.menu.showEntry", { name: entry.label })} stateText={entry.enabled ? t("common.shown") : t("common.hidden")} disabled={actions.toggling === entry.id}
          onChange={(enabled) => { actions.onToggle(entry, enabled); }} />
        <button type="button" className="secondary" aria-label={t("settings.menu.editEntry", { name: entry.label })} onClick={() => { actions.onEdit(entry); }}>{t("common.edit")}</button>
        <button type="button" className="secondary" aria-label={t("settings.menu.deleteEntry", { name: entry.label })} onClick={() => { actions.onDelete(entry); }}>{t("common.delete")}</button>
      </div>
    </div>
  );
}

export function EntryRow(props: { readonly entry: AdminMenuEntry; readonly actions: RowActions; readonly nested: boolean; readonly hint: DropHint | undefined }): JSX.Element {
  const { t } = useTranslation();
  const sortable = useSortableRow(props.entry.id);
  return (
    <li ref={sortable.setNodeRef} className={`menu-row${props.nested ? " nested" : ""}${sortable.dragging ? " dragging" : ""}${hintClass(props.entry.id, props.hint)}`}
      aria-label={t("settings.menu.entry", { name: props.entry.label })}>
      <RowBody entry={props.entry} actions={props.actions} handle={sortable.handle} />
    </li>
  );
}

function DropZone(props: { readonly folder: AdminMenuEntry; readonly children: ReactNode }): JSX.Element {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({ id: dropZoneId(props.folder.id) });
  return <ul ref={setNodeRef} className={`menu-children${isOver ? " over" : ""}`} aria-label={t("settings.menu.itemsIn", { name: props.folder.label })}>{props.children}</ul>;
}

export function FolderBlock(props: { readonly folder: AdminMenuEntry; readonly childIds: readonly string[]; readonly byId: ReadonlyMap<string, AdminMenuEntry>; readonly actions: RowActions; readonly hint: DropHint | undefined }): JSX.Element {
  const { t } = useTranslation();
  const sortable = useSortableRow(props.folder.id);
  const children = props.childIds.map((id) => props.byId.get(id)).filter((entry) => entry !== undefined);
  return (
    <li ref={sortable.setNodeRef} className={`menu-row folder${sortable.dragging ? " dragging" : ""}${hintClass(props.folder.id, props.hint)}`} aria-label={t("settings.menu.entry", { name: props.folder.label })}>
      <RowBody entry={props.folder} actions={props.actions} handle={sortable.handle} />
      <SortableContext items={[...props.childIds]} strategy={STAY_PUT}>
        <DropZone folder={props.folder}>
          {children.map((child) => <EntryRow key={child.id} entry={child} actions={props.actions} nested hint={props.hint} />)}
          {children.length === 0 ? <li className="drop-hint muted">{t("settings.menu.dropHint")}</li> : null}
        </DropZone>
      </SortableContext>
    </li>
  );
}
