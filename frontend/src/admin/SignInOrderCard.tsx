/**
 * Purpose: The "Sign-in order" card on Settings → System → Single sign-on.
 * Responsibilities: List the sign-in methods (enabled providers and Local accounts) in order and reorder them with a
 *                   drag handle (pointer or keyboard), saving each drop. Explains that providers above Local accounts
 *                   are tried automatically and that the sign-in page follows this order.
 * Public APIs: SignInOrderCard
 * Dependencies: react, react-i18next, @dnd-kit (core, sortable, utilities), ../api/http, ./use-resource
 * Notes: Needs settings.manage. While dragging the order is local; the drop saves it and reloads the server's order.
 *        Hidden when there's nothing to order (single sign-on off, or only one method).
 */
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { getJson, postJson } from "../api/http.js";
import { useResource } from "./use-resource.js";

type Method = { readonly kind: "provider"; readonly id: string; readonly slug: string; readonly displayName: string } | { readonly kind: "local" };

const LOCAL = "local";
const idOf = (method: Method): string => (method.kind === "local" ? LOCAL : method.id);

function Row(props: { readonly method: Method; readonly label: string; readonly automatic: boolean }): JSX.Element {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: idOf(props.method) });
  return (
    <li ref={setNodeRef} className={`menu-row${props.method.kind === "local" ? " folder" : ""}${isDragging ? " dragging" : ""}`}
      aria-label={props.label} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <div className="menu-row-body">
        <button type="button" className="drag-handle" aria-label={t("settings.signInOrder.drag", { name: props.label })} {...attributes} {...listeners}>⠿</button>
        <span className="menu-row-text">
          <strong>{props.label}</strong>
          {props.method.kind === "provider" ? <span className="muted"> {props.method.slug}</span> : null}
          {props.automatic ? <span className="badge">{t("settings.signInOrder.automatic")}</span> : null}
        </span>
      </div>
    </li>
  );
}

export function SignInOrderCard(props: { readonly reloadKey: number }): JSX.Element | null {
  const { t } = useTranslation();
  const methods = useResource(useCallback(() => getJson<Method[]>("/api/admin/sign-in-order"), []));
  const [order, setOrder] = useState<readonly string[]>([]);
  const loaded = methods.data;
  const reload = methods.reload;
  useEffect(() => { setOrder(loaded?.map(idOf) ?? []); }, [loaded]);
  useEffect(() => { void reload(); }, [props.reloadKey, reload]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  if (loaded === undefined || loaded.length < 2) {
    return null;
  }
  const byId = new Map(loaded.map((method) => [idOf(method), method]));
  const labelOf = (id: string | number | undefined): string => {
    const method = byId.get(String(id ?? ""));
    return method === undefined ? "" : method.kind === "local" ? t("settings.signInOrder.local") : method.displayName;
  };
  const localIndex = order.indexOf(LOCAL);
  const announcements: Announcements = {
    onDragStart: ({ active }) => t("settings.widgets.pickedUp", { name: labelOf(active.id) }),
    onDragOver: ({ active, over }) => (over === null ? t("settings.widgets.notOver", { name: labelOf(active.id) }) : t("settings.widgets.over", { name: labelOf(active.id), other: labelOf(over.id) })),
    onDragEnd: ({ active }) => t("settings.widgets.dropped", { name: labelOf(active.id) }),
    onDragCancel: ({ active }) => t("settings.widgets.cancelled", { name: labelOf(active.id) }),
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
    void methods.act(() => postJson("/api/admin/sign-in-order/move", { id: String(event.active.id), afterId: index === 0 ? null : next[index - 1] ?? null }));
  };

  return (
    <section className="card wide" aria-label={t("settings.signInOrder.title")}>
      <h2>{t("settings.signInOrder.title")}</h2>
      <p className="muted">{t(localIndex < 0 ? "settings.signInOrder.helpIdp" : "settings.signInOrder.help")}</p>
      {methods.error === undefined ? null : <p className="error" role="alert">{methods.error}</p>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t("settings.signInOrder.dragHelp") } }}>
        <SortableContext items={[...order]} strategy={verticalListSortingStrategy}>
          <ol className="menu-tree" aria-label={t("settings.signInOrder.listLabel")}>
            {order.map((id, index) => {
              const method = byId.get(id);
              return method === undefined ? null : <Row key={id} method={method} label={labelOf(id)} automatic={method.kind === "provider" && (localIndex < 0 || index < localIndex)} />;
            })}
          </ol>
        </SortableContext>
      </DndContext>
    </section>
  );
}
