/**
 * Purpose: Settings → Widgets → Configuration: the widgets on Home.
 * Responsibilities: List Home's widgets in order, reordered by dragging a handle (pointer or keyboard, like the menu
 *                   editor); show or hide a widget with its row's switch (saved at once); add one in steps
 *                   (AddWidgetWizard); open the editor dialog (setup, who sees it, what each group sees); delete after a
 *                   confirmation.
 * Public APIs: WidgetsAdminPage
 * Dependencies: react, react-i18next, @dnd-kit (core, sortable, utilities), ../../api/http, ../use-resource,
 *               ./AddWidgetWizard, ./WidgetEditor, ../../ui/ConfirmDialog, ../../ui/Switch
 * Notes: Needs widgets.manage. Secret values are never loaded here, only names. While dragging, the order is local;
 *        the drop saves it (POST /move with the widget it now follows) and the server's order is reloaded.
 */
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, deleteJson, errorText, getJson, postJson, putJson } from "../../api/http.js";
import type { GroupName, PersonName } from "../../app/types.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { Switch } from "../../ui/Switch.js";
import { useResource } from "../use-resource.js";
import type { AdminWidget, PackageView, SecretChoice } from "./widget-admin-types.js";
import { AddWidgetWizard } from "./AddWidgetWizard.js";
import { WidgetEditor } from "./WidgetEditor.js";

interface Data {
  readonly packages: PackageView[];
  readonly widgets: AdminWidget[];
  readonly groups: GroupName[];
  readonly people: PersonName[];
  readonly secrets: SecretChoice[];
}

interface RowProps {
  readonly widget: AdminWidget;
  readonly typeTitle: string;
  readonly groupNames: (ids: readonly string[]) => string;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
  readonly onToggle: (enabled: boolean) => void;
  readonly toggling: boolean;
}

function WidgetRow(props: RowProps): JSX.Element {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: props.widget.id });
  const { widget } = props;
  return (
    <li ref={setNodeRef} className={`menu-row widget-admin-row-item${isDragging ? " dragging" : ""}`} aria-label={t("settings.widgets.rowLabel", { name: widget.title })}
      style={{ transform: CSS.Translate.toString(transform), transition }}>
      <div className="menu-row-body">
        <button type="button" className="drag-handle" aria-label={t("settings.widgets.drag", { name: widget.title })} {...attributes} {...listeners}>⠿</button>
        <span className="menu-row-text">
          <strong>{widget.title}</strong> <span className="muted">{props.typeTitle}{widget.enabled ? "" : ` · ${t("settings.widgets.hidden")}`}</span>
          <span className="detail-line muted">{t("settings.widgets.shownTo", { groups: [...widget.allowGroups, ...widget.allowUsers].length === 0 ? t("settings.widgets.nobody") : props.groupNames([...widget.allowGroups, ...widget.allowUsers]) })}
            {[...widget.writeGroups, ...widget.writeUsers].length === 0 ? "" : ` · ${t("settings.widgets.canChange", { groups: props.groupNames([...widget.writeGroups, ...widget.writeUsers]) })}`}</span>
        </span>
        <span className="row">
          <Switch checked={widget.enabled} label={t("settings.widgets.showWidget", { name: widget.title })} stateText={widget.enabled ? t("common.shown") : t("common.hidden")} disabled={props.toggling} onChange={props.onToggle} />
          <button type="button" className="secondary" aria-label={t("settings.widgets.editWidget", { name: widget.title })} onClick={props.onEdit}>{t("common.edit")}</button>
          <button type="button" className="secondary" aria-label={t("settings.widgets.deleteWidget", { name: widget.title })} onClick={props.onDelete}>{t("common.delete")}</button>
        </span>
      </div>
    </li>
  );
}

export function WidgetsAdminPage(props: { readonly canCreateSecrets: boolean; readonly canInstall: boolean }): JSX.Element {
  const { t } = useTranslation();
  const data = useResource(useCallback(async (): Promise<Data> => {
    const [packages, widgets, groups, secrets, people] = await Promise.all([
      getJson<PackageView[]>("/api/admin/widget-packages"), getJson<AdminWidget[]>("/api/admin/widgets"),
      getJson<GroupName[]>("/api/admin/widgets/groups"), getJson<SecretChoice[]>("/api/admin/widgets/secrets"),
      getJson<PersonName[]>("/api/admin/widgets/people"),
    ]);
    return { packages, widgets, groups, secrets, people };
  }, []));
  const [editing, setEditing] = useState<string | undefined>(undefined); // a widget id
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [deleting, setDeleting] = useState<AdminWidget | undefined>(undefined);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
  const [order, setOrder] = useState<readonly string[]>([]);
  const [toggling, setToggling] = useState<string | undefined>(undefined);
  const [toggleError, setToggleError] = useState<string | undefined>(undefined);
  const toggle = (widget: AdminWidget, enabled: boolean): void => {
    setToggling(widget.id);
    setToggleError(undefined);
    setNotice(undefined);
    void putJson(`/api/admin/widgets/${widget.id}`, { version: widget.version, enabled })
      .then(() => { setNotice(t(enabled ? "settings.widgets.turnedOn" : "settings.widgets.turnedOff", { name: widget.title })); })
      .catch((caught: unknown) => {
        setToggleError(caught instanceof ApiError && caught.code === "stale" ? t("settings.widgets.staleToggle", { name: widget.title }) : errorText(caught));
      })
      .finally(() => { setToggling(undefined); void data.reload(); });
  };
  const widgets = data.data?.widgets ?? [];
  const loaded = data.data;
  useEffect(() => { setOrder(loaded?.widgets.map((widget) => widget.id) ?? []); }, [loaded]);
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  const ordered = order.map((id) => byId.get(id)).filter((widget): widget is AdminWidget => widget !== undefined);
  const title = (type: string): string => data.data?.packages.find((pkg) => pkg.manifest.id === type)?.manifest.title ?? type;
  /** Names of groups or people (ids from either list). */
  const groupNames = (ids: readonly string[]): string => ids.map((id) => data.data?.groups.find((group) => group.id === id)?.name
    ?? data.data?.people.find((person) => person.id === id)?.displayName ?? "?").join(", ");
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const nameOf = (id: string | number | undefined): string => byId.get(String(id ?? ""))?.title ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("settings.widgets.pickedUp", { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) => (over === null ? t("settings.widgets.notOver", { name: nameOf(active.id) }) : t("settings.widgets.over", { name: nameOf(active.id), other: nameOf(over.id) })),
    onDragEnd: ({ active }) => t("settings.widgets.dropped", { name: nameOf(active.id) }),
    onDragCancel: ({ active }) => t("settings.widgets.cancelled", { name: nameOf(active.id) }),
  };
  const onDragEnd = (event: DragEndEvent): void => {
    const from = order.indexOf(String(event.active.id));
    const to = event.over === null ? -1 : order.indexOf(String(event.over.id));
    if (from < 0 || to < 0 || from === to) {
      return;
    }
    const next = arrayMove([...order], from, to);
    setOrder(next);
    const index = next.indexOf(String(event.active.id));
    void data.act(() => postJson(`/api/admin/widgets/${String(event.active.id)}/move`, { afterId: index === 0 ? null : next[index - 1] ?? null }));
  };

  return (
    <section className="page">
      <h1>{t("settings.pages.widgets")}</h1>
      <p className="muted">{t("settings.widgets.intro")}</p>
      {data.error === undefined ? null : <p className="error" role="alert">{data.error}</p>}
      {data.data === undefined ? <p aria-busy="true">{t("common.loading")}</p> : (
        <>
          <div className="row"><button type="button" onClick={() => { setAdding(true); setNotice(undefined); }}>{t("settings.widgets.add")}</button></div>
          {notice === undefined ? null : <p className="muted" role="status">{notice}</p>}
          {toggleError === undefined ? null : <p className="error" role="alert">{toggleError}</p>}
          {ordered.length === 0 ? <p className="muted">{t("settings.widgets.none")}</p> : (
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}
              accessibility={{ announcements, screenReaderInstructions: { draggable: t("settings.widgets.dragHelp") } }}>
              <SortableContext items={[...order]} strategy={verticalListSortingStrategy}>
                <div className="card wide">
                  <ol className="menu-tree" aria-label={t("settings.widgets.listLabel")}>
                    {ordered.map((widget) => (
                      <WidgetRow key={widget.id} widget={widget} typeTitle={title(widget.type)} groupNames={groupNames}
                        onEdit={() => { setEditing(widget.id); setNotice(undefined); }}
                        onDelete={() => { setDeleting(widget); setDeleteError(undefined); }}
                        toggling={toggling === widget.id} onToggle={(enabled) => { toggle(widget, enabled); }} />
                    ))}
                  </ol>
                </div>
              </SortableContext>
            </DndContext>
          )}
          {adding ? (
            <AddWidgetWizard packages={data.data.packages} groups={data.data.groups} people={data.data.people} secrets={data.data.secrets}
              canCreateSecrets={props.canCreateSecrets} canInstall={props.canInstall} onChanged={data.reload} onClose={() => { setAdding(false); }} />
          ) : null}
          {((): JSX.Element | null => {
            const edited = widgets.find((widget) => widget.id === editing);
            return edited === undefined ? null : (
              <WidgetEditor key={edited.id} widget={edited} packages={data.data.packages} groups={data.data.groups} people={data.data.people} secrets={data.data.secrets} canCreateSecrets={props.canCreateSecrets}
                onSaved={async () => {
                  await data.reload();
                  setEditing(undefined);
                  setNotice(t("common.saved"));
                }} onCancel={() => { setEditing(undefined); }} />
            );
          })()}
          {deleting === undefined ? null : (
            <ConfirmDialog title={t("settings.widgets.deleteTitle", { name: deleting.title })} message={t("settings.widgets.deleteText")} confirmLabel={t("common.delete")}
              error={deleteError} onCancel={() => { setDeleting(undefined); }}
              onConfirm={async () => {
                const failed = await data.attempt(() => deleteJson(`/api/admin/widgets/${deleting.id}`));
                setDeleteError(failed);
                if (failed === undefined) {
                  setDeleting(undefined);
                }
                return failed === undefined;
              }} />
          )}
        </>
      )}
    </section>
  );
}
