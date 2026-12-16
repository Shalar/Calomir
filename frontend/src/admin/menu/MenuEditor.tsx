/**
 * Purpose: The admin menu editor (Settings → Menu → Menu editor).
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
import { useTranslation } from "react-i18next";
import { ApiError, deleteJson, errorText, getJson, postJson, putJson } from "../../api/http.js";
import type { AdminMenu, AdminMenuEntry, FrameStatus, GroupName, PersonName } from "../../app/types.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { formErrorsFrom, generalError, NO_ERRORS, type FormErrors } from "../../ui/form-errors.js";
import { containerOf, layoutOf, moveEntry, placementOf, samePlacement, TOP, type Layout } from "./menu-layout.js";
import { draftFor, entrySpec, MenuEntryDialog, type EntryDraft } from "./MenuEntryDialog.js";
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
  const { t } = useTranslation();
  const [deleting, setDeleting] = useState<AdminMenuEntry | undefined>(undefined);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
  const [tree, setTree] = useState<AdminMenu | undefined>(undefined);
  const [groups, setGroups] = useState<GroupName[]>([]);
  const [people, setPeople] = useState<PersonName[]>([]);
  const [customIcons, setCustomIcons] = useState<string[]>([]);
  const [layout, setLayout] = useState<Layout>({ containers: { [TOP]: [] } });
  const [message, setMessage] = useState<{ readonly text: string; readonly error: boolean } | undefined>(undefined);
  const [editing, setEditing] = useState<{ readonly draft: EntryDraft; readonly errors: FormErrors } | undefined>(undefined);
  const [hint, setHint] = useState<DropHint | undefined>(undefined);
  const [dragging, setDragging] = useState<string | undefined>(undefined);
  const [toggling, setToggling] = useState<string | undefined>(undefined);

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
    getJson<GroupName[]>("/api/admin/menu/groups").then(setGroups, () => { setGroups([]); });
    getJson<PersonName[]>("/api/admin/menu/people").then(setPeople, () => { setPeople([]); });
    getJson<string[]>("/api/admin/menu/custom-icons").then(setCustomIcons, () => { setCustomIcons([]); });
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
    return byId.get(key.startsWith("drop:") ? key.slice(5) : key)?.label ?? t("settings.menu.theMenu");
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("settings.menu.pickedUp", { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) => (over === null ? t("settings.menu.notOver", { name: nameOf(active.id) })
      : String(over.id).startsWith("drop:") ? t("settings.menu.overFolder", { name: nameOf(active.id), folder: nameOf(over.id) }) : t("settings.menu.over", { name: nameOf(active.id), other: nameOf(over.id) })),
    onDragEnd: ({ active }) => t("settings.menu.dropped", { name: nameOf(active.id) }),
    onDragCancel: ({ active }) => t("settings.menu.cancelled", { name: nameOf(active.id) }),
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
      setMessage({ text: t("settings.menu.moved", { name: entry.label }), error: false });
      await reload();
      return true;
    } catch (caught: unknown) {
      const current = staleTree(caught);
      if (current === undefined) {
        setMessage({ text: errorText(caught), error: true });
        await reload();
      } else {
        show(current);
        setMessage({ text: t("settings.menu.staleMove"), error: true });
      }
      return false;
    }
  };

  const save = async (draft: EntryDraft): Promise<void> => {
    try {
      if (draft.id === undefined) {
        await postJson(`${BASE}/entries`, draft.kind === "folder"
          ? { kind: "folder", label: draft.label, icon: iconOf(draft), enabled: draft.enabled }
          : { kind: "item", label: draft.label, icon: iconOf(draft), url: draft.url, pingUrl: draft.pingUrl === "" ? null : draft.pingUrl, openMode: draft.openMode, parentId: draft.parentId, enabled: draft.enabled, allowGroups: draft.allowGroups, denyGroups: draft.denyGroups, allowUsers: draft.allowUsers, denyUsers: draft.denyUsers });
      } else {
        const entry = byId.get(draft.id);
        await putJson(`${BASE}/entries/${draft.id}`, draft.kind === "folder"
          ? { version: draft.version, label: draft.label, icon: iconOf(draft), enabled: draft.enabled }
          : { version: draft.version, label: draft.label, icon: iconOf(draft), url: draft.url, pingUrl: draft.pingUrl === "" ? null : draft.pingUrl, openMode: draft.openMode, enabled: draft.enabled, allowGroups: draft.allowGroups, denyGroups: draft.denyGroups, allowUsers: draft.allowUsers, denyUsers: draft.denyUsers });
        if (entry !== undefined && entry.parentId !== draft.parentId) {
          const siblings = draft.parentId === null ? (tree?.entries ?? []) : (byId.get(draft.parentId)?.children ?? []);
          await saveMove(entry, draft.parentId, siblings.at(-1)?.id ?? null, draft.version + 1);
        }
      }
      setEditing(undefined);
      setMessage({ text: t("settings.menu.saved", { name: draft.label }), error: false });
      await reload();
    } catch (caught: unknown) {
      const current = staleTree(caught);
      if (current !== undefined) {
        show(current);
      }
      setEditing({ draft, errors: current === undefined ? formErrorsFrom(caught, entrySpec(t)) : generalError(t("settings.menu.staleEdit")) });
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
    groupName: (id) => groups.find((group) => group.id === id)?.name ?? t("settings.menu.deletedGroup"),
    personName: (id) => people.find((person) => person.id === id)?.displayName ?? t("settings.menu.deletedPerson"),
    onEdit: (entry) => { setEditing({ draft: draftFor(entry, entry.kind, groups), errors: NO_ERRORS }); },
    onDelete: (entry) => { setDeleting(entry); setDeleteError(undefined); },
    toggling,
    onToggle: (entry, enabled) => {
      setToggling(entry.id);
      void putJson(`${BASE}/entries/${entry.id}`, { version: entry.version, enabled })
        .then(() => { setMessage({ text: t(enabled ? "settings.menu.turnedOn" : "settings.menu.turnedOff", { name: entry.label }), error: false }); })
        .catch((caught: unknown) => { setMessage({ text: staleTree(caught) === undefined ? errorText(caught) : t("settings.menu.staleToggle", { name: entry.label }), error: true }); })
        .finally(() => { setToggling(undefined); void reload(); });
    },
  };

  const topIds = layout.containers[TOP] ?? [];
  return (
    <section className="page menu-editor">
      <h1>{t("settings.pages.menu")}</h1>
      <p className="muted">{t("settings.menu.intro")}</p>
      <p className="warning">{t("settings.menu.warning")}</p>
      <div className="row">
        <button type="button" onClick={() => { setEditing({ draft: draftFor(undefined, "item", groups), errors: NO_ERRORS }); }}>{t("settings.menu.addItem")}</button>
        <button type="button" className="secondary" onClick={() => { setEditing({ draft: draftFor(undefined, "folder", groups), errors: NO_ERRORS }); }}>{t("settings.menu.addFolder")}</button>
      </div>
      {message === undefined ? null : <p className={message.error ? "error" : "muted"} role={message.error ? "alert" : "status"}>{message.text}</p>}
      <DndContext sensors={sensors} collisionDetection={collisions} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={(event) => { setDragging(String(event.active.id)); }} onDragMove={onDragMove} accessibility={{ announcements, screenReaderInstructions: { draggable: t("settings.menu.dragHelp") } }} onDragEnd={onDragEnd} onDragCancel={() => { setHint(undefined); setDragging(undefined); }}>
        <SortableContext items={[...topIds]} strategy={STAY_PUT}>
          {/* The list is one glass card; the row being dragged floats outside it (a frosted card would hold it). */}
          <div className="card wide">
            <ul className="menu-tree" aria-label={t("settings.menu.entries")}>
              {topIds.map((id) => {
                const entry = byId.get(id);
                if (entry === undefined) {
                  return null;
                }
                return entry.kind === "folder"
                  ? <FolderBlock key={id} folder={entry} childIds={layout.containers[id] ?? []} byId={byId} actions={actions} hint={hint} />
                  : <EntryRow key={id} entry={entry} actions={actions} nested={false} hint={hint} />;
              })}
              {topIds.length === 0 && tree !== undefined ? <li className="muted">{t("settings.menu.empty")}</li> : null}
            </ul>
          </div>
        </SortableContext>
        <DragOverlay>
          {dragging === undefined ? null : <div className="menu-row drag-preview">{byId.get(dragging)?.label}</div>}
        </DragOverlay>
      </DndContext>
      {editing === undefined ? null : (
        <MenuEntryDialog key={editing.draft.id ?? `new-${editing.draft.kind}`} initial={editing.draft} groups={groups} people={people} customIcons={customIcons} folders={folders} errors={editing.errors}
          onSave={(draft) => { void save(draft); }} onCancel={() => { setEditing(undefined); }}
          onCheckFraming={editing.draft.id === undefined ? undefined : async (): Promise<FrameStatus | undefined> => checkFraming(editing.draft.id ?? "")} />
      )}
      {deleting === undefined ? null : (
        <ConfirmDialog title={t(deleting.kind === "folder" ? "settings.menu.deleteFolderTitle" : "settings.menu.deleteItemTitle", { name: deleting.label })}
          message={deleting.kind === "folder" ? t("settings.menu.deleteFolderText") : t("settings.menu.deleteItemText")} confirmLabel={t("common.delete")}
          error={deleteError} onCancel={() => { setDeleting(undefined); }}
          onConfirm={async () => {
            try {
              await deleteJson(`${BASE}/entries/${deleting.id}`);
              setMessage({ text: t("settings.menu.deleted", { name: deleting.label }), error: false });
              setDeleting(undefined);
              return true;
            } catch (caught: unknown) {
              setDeleteError(errorText(caught));
              return false;
            } finally {
              void reload();
            }
          }} />
      )}
    </section>
  );
}
