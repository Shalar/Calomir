/**
 * Purpose: The admin menu editor (Settings → Menu).
 * Responsibilities: Show the whole menu as a drag-and-drop tree (folders at the top level, items inside at
 *                   most one folder), add/edit/delete entries, save each move with the entry's version, and
 *                   on a stale move switch to the current tree the server sends back.
 * Public APIs: MenuEditor
 * Dependencies: react, @dnd-kit/core, @dnd-kit/sortable, ../../api/http, ../../app/types, ./menu-layout,
 *               ./MenuTreeRows, ./MenuEntryDialog
 * Notes: The local arrangement changes while dragging; the server's tree is the truth after every save.
 */
import {
  closestCenter, DndContext, KeyboardSensor, MeasuringStrategy, PointerSensor, pointerWithin, useSensor, useSensors,
  DragOverlay, type Announcements, type ClientRect, type CollisionDetection, type DragEndEvent, type DragMoveEvent,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, type SortingStrategy } from "@dnd-kit/sortable";
import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import { ApiError, deleteJson, errorText, getJson, postJson, putJson } from "../../api/http.js";
import type { AdminMenu, AdminMenuEntry, FrameStatus, GroupSummary } from "../../app/types.js";
import { containerOf, layoutOf, moveEntry, placementOf, samePlacement, TOP, type Layout } from "./menu-layout.js";
import { draftFor, MenuEntryDialog, type EntryDraft } from "./MenuEntryDialog.js";
import { EntryRow, FolderBlock, type DropHint, type RowActions } from "./MenuTreeRows.js";

const BASE = "/api/admin/menu";

/** Rows stay put while dragging (a floating copy follows the pointer and a line marks the drop spot), so
 *  folders don't slide away from the pointer. */
const STAY_PUT: SortingStrategy = () => null;

const iconOf = (draft: EntryDraft): string | null => (draft.icon.trim() === "" ? null : draft.icon.trim());

function staleTree(caught: unknown): AdminMenu | undefined {
  if (caught instanceof ApiError && caught.code === "stale") {
    const current = (caught.body as { current?: AdminMenu } | undefined)?.current;
    return current;
  }
  return undefined;
}

export function MenuEditor(): JSX.Element {
  const [tree, setTree] = useState<AdminMenu | undefined>(undefined);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [layout, setLayout] = useState<Layout>({ containers: { [TOP]: [] } });
  const [message, setMessage] = useState<{ readonly text: string; readonly error: boolean } | undefined>(undefined);
  const [editing, setEditing] = useState<{ readonly draft: EntryDraft; readonly error: string | undefined } | undefined>(undefined);
  const [hint, setHint] = useState<DropHint | undefined>(undefined);
  const [dragging, setDragging] = useState<string | undefined>(undefined);

  const show = useCallback((next: AdminMenu): void => { setTree(next); setLayout(layoutOf(next.entries)); }, []);
  const reload = useCallback(async (): Promise<void> => {
    try {
      show(await getJson<AdminMenu>(BASE));
    } catch (caught: unknown) {
      setMessage({ text: errorText(caught), error: true });
    }
  }, [show]);
  useEffect(() => {
    void reload();
    getJson<GroupSummary[]>("/api/admin/groups").then(setGroups, () => { setGroups([]); });
  }, [reload]);

  const byId = useMemo(() => {
    const map = new Map<string, AdminMenuEntry>();
    for (const entry of tree?.entries ?? []) {
      map.set(entry.id, entry);
      for (const child of entry.children) {
        map.set(child.id, child);
      }
    }
    return map;
  }, [tree]);
  const original = useMemo(() => layoutOf(tree?.entries ?? []), [tree]);
  const folders = (tree?.entries ?? []).filter((entry) => entry.kind === "folder");

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const collisions: CollisionDetection = useCallback((args) => {
    const activeIsFolder = byId.get(String(args.active.id))?.kind === "folder";
    const topIds = new Set(original.containers[TOP] ?? []);
    const droppableContainers = activeIsFolder ? args.droppableContainers.filter((container) => topIds.has(String(container.id))) : args.droppableContainers;
    const within = pointerWithin({ ...args, droppableContainers });
    // Prefer the innermost target: an item or drop zone inside a folder over the folder block itself.
    const inner = within.filter((hit) => !(byId.get(String(hit.id))?.kind === "folder" && within.length > 1));
    return inner.length > 0 ? inner : closestCenter({ ...args, droppableContainers });
  }, [byId, original]);

  // Screen-reader announcements by entry name (dnd-kit's defaults read out ids).
  const nameOf = (id: string | number | undefined): string => {
    const key = String(id ?? "");
    return byId.get(key.startsWith("drop:") ? key.slice(5) : key)?.label ?? "the menu";
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) => (over === null ? `${nameOf(active.id)} is no longer over an entry.` : `${nameOf(active.id)} is over ${String(over.id).startsWith("drop:") ? `the ${nameOf(over.id)} folder` : nameOf(over.id)}.`),
    onDragEnd: ({ active }) => `Dropped ${nameOf(active.id)}.`,
    onDragCancel: ({ active }) => `Moving ${nameOf(active.id)} was cancelled.`,
  };

  /** Where the dragged entry would land: a container and an index in it (the entry itself excluded). */
  const dropTargetOf = (activeId: string, over: DragMoveEvent["over"], activeRect: ClientRect | null): DropHint | undefined => {
    if (over === null) {
      return undefined;
    }
    const overId = String(over.id);
    const activeIsFolder = byId.get(activeId)?.kind === "folder";
    if (overId.startsWith("drop:")) {
      const folder = overId.slice(5);
      return activeIsFolder ? undefined : { overId, container: folder, index: (layout.containers[folder] ?? []).filter((id) => id !== activeId).length, side: "inside" };
    }
    const container = containerOf(layout, overId);
    if (container === undefined || overId === activeId || (activeIsFolder && container !== TOP)) {
      return undefined;
    }
    const ids = (layout.containers[container] ?? []).filter((id) => id !== activeId);
    const below = activeRect !== null && activeRect.top + activeRect.height / 2 > over.rect.top + Math.min(over.rect.height, 64) / 2;
    return { overId, container, index: ids.indexOf(overId) + (below ? 1 : 0), side: below ? "after" : "before" };
  };

  const onDragMove = (event: DragMoveEvent): void => {
    const next = dropTargetOf(String(event.active.id), event.over, event.active.rect.current.translated);
    setHint((current) => (current?.overId === next?.overId && current?.side === next?.side ? current : next));
  };

  const onDragEnd = (event: DragEndEvent): void => {
    const activeId = String(event.active.id);
    const entry = byId.get(activeId);
    const target = dropTargetOf(activeId, event.over, event.active.rect.current.translated);
    setHint(undefined);
    setDragging(undefined);
    if (entry === undefined || target === undefined) {
      return;
    }
    const next = moveEntry(layout, activeId, target.container, target.index);
    const placement = placementOf(next, activeId);
    if (placement === undefined || samePlacement(placement, placementOf(original, activeId))) {
      return;
    }
    setLayout(next);
    void saveMove(entry, placement.parentId, placement.afterId);
  };

  const saveMove = async (entry: AdminMenuEntry, parentId: string | null, afterId: string | null, version = entry.version): Promise<boolean> => {
    try {
      await postJson(`${BASE}/entries/${entry.id}/move`, { version, parentId, afterId });
      setMessage({ text: `Moved ${entry.label}.`, error: false });
      await reload();
      return true;
    } catch (caught: unknown) {
      const current = staleTree(caught);
      if (current === undefined) {
        setMessage({ text: errorText(caught), error: true });
        await reload();
      } else {
        show(current);
        setMessage({ text: "Someone else changed the menu meanwhile. This is the current menu; try the move again.", error: true });
      }
      return false;
    }
  };

  const save = async (draft: EntryDraft): Promise<void> => {
    try {
      if (draft.id === undefined) {
        await postJson(`${BASE}/entries`, draft.kind === "folder"
          ? { kind: "folder", label: draft.label, icon: iconOf(draft), enabled: draft.enabled }
          : { kind: "item", label: draft.label, icon: iconOf(draft), url: draft.url, openMode: draft.openMode, parentId: draft.parentId, enabled: draft.enabled, allowGroups: draft.allowGroups, denyGroups: draft.denyGroups });
      } else {
        const entry = byId.get(draft.id);
        await putJson(`${BASE}/entries/${draft.id}`, draft.kind === "folder"
          ? { version: draft.version, label: draft.label, icon: iconOf(draft), enabled: draft.enabled }
          : { version: draft.version, label: draft.label, icon: iconOf(draft), url: draft.url, openMode: draft.openMode, enabled: draft.enabled, allowGroups: draft.allowGroups, denyGroups: draft.denyGroups });
        if (entry !== undefined && entry.parentId !== draft.parentId) {
          const siblings = draft.parentId === null ? (tree?.entries ?? []) : (byId.get(draft.parentId)?.children ?? []);
          await saveMove(entry, draft.parentId, siblings.at(-1)?.id ?? null, draft.version + 1);
        }
      }
      setEditing(undefined);
      setMessage({ text: `Saved ${draft.label}.`, error: false });
      await reload();
    } catch (caught: unknown) {
      const current = staleTree(caught);
      if (current !== undefined) {
        show(current);
      }
      setEditing({ draft, error: current === undefined ? errorText(caught) : "Someone else changed this entry meanwhile. Close and edit it again to see their changes." });
    }
  };

  const checkFraming = async (id: string): Promise<FrameStatus | undefined> => {
    try {
      const result = await postJson<{ frameStatus: FrameStatus }>(`${BASE}/entries/${id}/frame-check`, {});
      await reload();
      return result.frameStatus;
    } catch (caught: unknown) {
      setMessage({ text: errorText(caught), error: true });
      return undefined;
    }
  };

  const actions: RowActions = {
    groupName: (id) => groups.find((group) => group.id === id)?.name ?? "(deleted group)",
    onEdit: (entry) => { setEditing({ draft: draftFor(entry, entry.kind, groups), error: undefined }); },
    onDelete: (entry) => {
      deleteJson(`${BASE}/entries/${entry.id}`).then(() => { setMessage({ text: `Deleted ${entry.label}.`, error: false }); }, (caught: unknown) => { setMessage({ text: errorText(caught), error: true }); }).finally(() => { void reload(); });
    },
  };

  const topIds = layout.containers[TOP] ?? [];
  return (
    <section className="page menu-editor">
      <h1>Menu</h1>
      <p className="muted">Drag entries to reorder them or to move items in and out of folders. Folders can't go inside folders.</p>
      <p className="warning">The menu only decides what people see. Hiding an item doesn't secure the service behind it: protect each service with its own sign-in.</p>
      <div className="row">
        <button type="button" onClick={() => { setEditing({ draft: draftFor(undefined, "item", groups), error: undefined }); }}>Add item</button>
        <button type="button" className="secondary" onClick={() => { setEditing({ draft: draftFor(undefined, "folder", groups), error: undefined }); }}>Add folder</button>
      </div>
      {message === undefined ? null : <p className={message.error ? "error" : "muted"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      <DndContext sensors={sensors} collisionDetection={collisions} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={(event) => { setDragging(String(event.active.id)); }} onDragMove={onDragMove} accessibility={{ announcements, screenReaderInstructions: { draggable: "Press Space to pick up an entry, use the arrow keys to move it, and press Space again to drop it. Press Escape to cancel." } }} onDragEnd={onDragEnd} onDragCancel={() => { setHint(undefined); setDragging(undefined); }}>
        <SortableContext items={[...topIds]} strategy={STAY_PUT}>
          <ul className="menu-tree" aria-label="Menu entries">
            {topIds.map((id) => {
              const entry = byId.get(id);
              if (entry === undefined) {
                return null;
              }
              return entry.kind === "folder"
                ? <FolderBlock key={id} folder={entry} childIds={layout.containers[id] ?? []} byId={byId} actions={actions} hint={hint} />
                : <EntryRow key={id} entry={entry} actions={actions} nested={false} hint={hint} />;
            })}
            {topIds.length === 0 && tree !== undefined ? <li className="muted">The menu is empty. Add an item to get started.</li> : null}
          </ul>
        </SortableContext>
        <DragOverlay>
          {dragging === undefined ? null : <div className="menu-row drag-preview">{byId.get(dragging)?.label}</div>}
        </DragOverlay>
      </DndContext>
      {editing === undefined ? null : (
        <MenuEntryDialog key={editing.draft.id ?? `new-${editing.draft.kind}`} initial={editing.draft} groups={groups} folders={folders} error={editing.error}
          onSave={(draft) => { void save(draft); }} onCancel={() => { setEditing(undefined); }}
          onCheckFraming={editing.draft.id === undefined ? undefined : async (): Promise<FrameStatus | undefined> => checkFraming(editing.draft.id ?? "")} />
      )}
    </section>
  );
}
