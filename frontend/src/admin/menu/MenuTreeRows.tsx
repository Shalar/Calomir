/**
 * Purpose: The draggable rows of the menu editor.
 * Responsibilities: A sortable row per entry (drag handle, name, badges, who can see it, edit and delete
 *                   with confirmation) and a folder block holding its own sortable list plus a drop zone.
 * Public APIs: EntryRow, FolderBlock, dropZoneId, DropHint, RowActions
 * Dependencies: react, @dnd-kit/core, @dnd-kit/sortable, ../../app/types, ../../shell/EntryGlyph
 * Notes: The drag handle is a real button, so keyboard users can pick up an entry with Space and move it
 *        with the arrow keys (dnd-kit's keyboard sensor).
 */
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, useSortable, type SortingStrategy } from "@dnd-kit/sortable";
import { useState, type JSX, type ReactNode } from "react";
import type { AdminMenuEntry } from "../../app/types.js";
import { EntryGlyph } from "../../shell/EntryGlyph.js";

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
  readonly onEdit: (entry: AdminMenuEntry) => void;
  readonly onDelete: (entry: AdminMenuEntry) => void;
}

function useSortableRow(id: string): { setNodeRef: (node: HTMLElement | null) => void; handle: Record<string, unknown>; dragging: boolean } {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({ id });
  return { setNodeRef, handle: { ...attributes, ...listeners }, dragging: isDragging };
}

function Summary(props: { readonly entry: AdminMenuEntry; readonly actions: RowActions }): JSX.Element {
  const { entry, actions } = props;
  if (entry.kind === "folder") {
    return <span className="muted">Folder · shows when it holds an item the user can see</span>;
  }
  const allowed = entry.allowGroups.map(actions.groupName);
  const denied = entry.denyGroups.map(actions.groupName);
  return (
    <span className="muted">
      {allowed.length === 0 ? "Visible to nobody" : `Allowed: ${allowed.join(", ")}`}
      {denied.length === 0 ? "" : ` · Denied: ${denied.join(", ")}`}
    </span>
  );
}

function RowBody(props: { readonly entry: AdminMenuEntry; readonly actions: RowActions; readonly handle: Record<string, unknown> }): JSX.Element {
  const { entry, actions } = props;
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="menu-row-body">
      <button type="button" className="drag-handle" aria-label={`Drag ${entry.label}`} {...props.handle}>⠿</button>
      <EntryGlyph label={entry.label} icon={entry.icon} url={entry.url} />
      <div className="menu-row-text">
        <strong>{entry.label}</strong>
        {entry.enabled ? null : <span className="badge">off</span>}
        {entry.kind === "item" && entry.openMode === "tab" ? <span className="badge">new tab</span> : null}
        {entry.frameStatus === "blocked" && entry.openMode === "frame" ? <span className="badge warn">can't be framed</span> : null}
        <br />
        <Summary entry={entry} actions={actions} />
      </div>
      {confirming ? (
        <div className="row">
          <span>{entry.kind === "folder" ? "Delete folder? Its items move to the top level." : "Delete this item?"}</span>
          <button type="button" className="danger" onClick={() => { setConfirming(false); actions.onDelete(entry); }}>Delete</button>
          <button type="button" className="secondary" onClick={() => { setConfirming(false); }}>Keep</button>
        </div>
      ) : (
        <div className="row">
          <button type="button" className="secondary" aria-label={`Edit ${entry.label}`} onClick={() => { actions.onEdit(entry); }}>Edit</button>
          <button type="button" className="secondary" aria-label={`Delete ${entry.label}`} onClick={() => { setConfirming(true); }}>Delete</button>
        </div>
      )}
    </div>
  );
}

export function EntryRow(props: { readonly entry: AdminMenuEntry; readonly actions: RowActions; readonly nested: boolean; readonly hint: DropHint | undefined }): JSX.Element {
  const sortable = useSortableRow(props.entry.id);
  return (
    <li ref={sortable.setNodeRef} className={`menu-row${props.nested ? " nested" : ""}${sortable.dragging ? " dragging" : ""}${hintClass(props.entry.id, props.hint)}`}
      aria-label={`Menu entry ${props.entry.label}`}>
      <RowBody entry={props.entry} actions={props.actions} handle={sortable.handle} />
    </li>
  );
}

function DropZone(props: { readonly folder: AdminMenuEntry; readonly children: ReactNode }): JSX.Element {
  const { setNodeRef, isOver } = useDroppable({ id: dropZoneId(props.folder.id) });
  return <ul ref={setNodeRef} className={`menu-children${isOver ? " over" : ""}`} aria-label={`Items in ${props.folder.label}`}>{props.children}</ul>;
}

export function FolderBlock(props: { readonly folder: AdminMenuEntry; readonly childIds: readonly string[]; readonly byId: ReadonlyMap<string, AdminMenuEntry>; readonly actions: RowActions; readonly hint: DropHint | undefined }): JSX.Element {
  const sortable = useSortableRow(props.folder.id);
  const children = props.childIds.map((id) => props.byId.get(id)).filter((entry) => entry !== undefined);
  return (
    <li ref={sortable.setNodeRef} className={`menu-row folder${sortable.dragging ? " dragging" : ""}${hintClass(props.folder.id, props.hint)}`} aria-label={`Menu entry ${props.folder.label}`}>
      <RowBody entry={props.folder} actions={props.actions} handle={sortable.handle} />
      <SortableContext items={[...props.childIds]} strategy={STAY_PUT}>
        <DropZone folder={props.folder}>
          {children.map((child) => <EntryRow key={child.id} entry={child} actions={props.actions} nested hint={props.hint} />)}
          {children.length === 0 ? <li className="drop-hint muted">Drag items here to put them in this folder.</li> : null}
        </DropZone>
      </SortableContext>
    </li>
  );
}
