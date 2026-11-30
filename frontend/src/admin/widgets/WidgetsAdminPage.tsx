/**
 * Purpose: Settings → Widgets: packages, and the widgets on Home.
 * Responsibilities: Load packages, widgets, groups and secret names; list Home's widgets in order (move up/down, edit,
 *                   delete); open the editor (settings, who sees it, what each group sees), reopening a new widget
 *                   after its first save so its tags can be assigned.
 * Public APIs: WidgetsAdminPage
 * Dependencies: react, ../../api/http, ../use-resource, ./PackagesCard, ./WidgetEditor
 * Notes: Needs widgets.manage. Secret values are never loaded here, only names.
 */
import { useCallback, useState, type JSX } from "react";
import { deleteJson, getJson, postJson } from "../../api/http.js";
import type { GroupName } from "../../app/types.js";
import { useResource } from "../use-resource.js";
import { PackagesCard } from "./PackagesCard.js";
import type { AdminWidget, PackageView, SecretChoice } from "./widget-admin-types.js";
import { WidgetEditor } from "./WidgetEditor.js";

interface Data {
  readonly packages: PackageView[];
  readonly widgets: AdminWidget[];
  readonly groups: GroupName[];
  readonly secrets: SecretChoice[];
}

export function WidgetsAdminPage(): JSX.Element {
  const data = useResource(useCallback(async (): Promise<Data> => {
    const [packages, widgets, groups, secrets] = await Promise.all([
      getJson<PackageView[]>("/api/admin/widget-packages"), getJson<AdminWidget[]>("/api/admin/widgets"),
      getJson<GroupName[]>("/api/admin/widgets/groups"), getJson<SecretChoice[]>("/api/admin/widgets/secrets"),
    ]);
    return { packages, widgets, groups, secrets };
  }, []));
  const [editing, setEditing] = useState<string | undefined>(undefined); // a widget id, or "new"
  const [reopened, setReopened] = useState(false); // a just-created widget, opened on its data filters
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [deleting, setDeleting] = useState<string | undefined>(undefined);
  const widgets = data.data?.widgets ?? [];
  const title = (type: string): string => data.data?.packages.find((pkg) => pkg.manifest.id === type)?.manifest.title ?? type;
  const groupNames = (ids: readonly string[]): string => ids.map((id) => data.data?.groups.find((group) => group.id === id)?.name ?? "?").join(", ");
  const move = (index: number, by: -1 | 1): void => {
    const widget = widgets[index];
    const target = index + by;
    if (widget === undefined || target < 0 || target >= widgets.length) {
      return;
    }
    const others = widgets.filter((candidate) => candidate.id !== widget.id);
    const after = target === 0 ? null : others[target - 1]?.id ?? null;
    void data.act(() => postJson(`/api/admin/widgets/${widget.id}/move`, { afterId: after }));
  };

  return (
    <section className="page">
      <h1>Widgets</h1>
      {data.error === undefined ? null : <p className="error" role="alert">{data.error}</p>}
      {data.data === undefined ? <p aria-busy="true">Loading…</p> : (
        <>
          <div className="card wide" aria-label="Widgets on Home">
            <h2>On Home</h2>
            {widgets.length === 0 ? <p className="muted">No widgets on Home yet.</p> : (
              <ol className="widget-admin-list">
                {widgets.map((widget, index) => (
                  <li key={widget.id} aria-label={`Widget ${widget.title}`}>
                    <div className="widget-admin-row">
                      <span><strong>{widget.title}</strong> <span className="muted">{title(widget.type)}{widget.enabled ? "" : " · hidden"}</span>
                        <span className="detail-line muted">Shown to: {widget.allowGroups.length === 0 ? "nobody yet" : groupNames(widget.allowGroups)}{widget.writeGroups.length === 0 ? "" : ` · can change data: ${groupNames(widget.writeGroups)}`}</span></span>
                      <span className="row">
                        <button type="button" className="secondary" aria-label={`Move ${widget.title} up`} disabled={index === 0} onClick={() => { move(index, -1); }}>↑</button>
                        <button type="button" className="secondary" aria-label={`Move ${widget.title} down`} disabled={index === widgets.length - 1} onClick={() => { move(index, 1); }}>↓</button>
                        <button type="button" className="secondary" onClick={() => { setEditing(widget.id); setReopened(false); setNotice(undefined); }}>Edit</button>
                        {deleting === widget.id
                          ? <button type="button" className="danger" onClick={() => { setDeleting(undefined); void data.act(() => deleteJson(`/api/admin/widgets/${widget.id}`)); }}>Confirm delete</button>
                          : <button type="button" className="secondary" onClick={() => { setDeleting(widget.id); }}>Delete</button>}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {editing === undefined ? <button type="button" onClick={() => { setEditing("new"); setReopened(false); setNotice(undefined); }}>Add a widget</button> : null}
            {notice === undefined ? null : <p className="muted" role="status">{notice}</p>}
          </div>
          {editing === undefined ? null : (
            <WidgetEditor key={editing} initialTab={reopened ? "filters" : "setup"} widget={widgets.find((widget) => widget.id === editing)} packages={data.data.packages} groups={data.data.groups} secrets={data.data.secrets}
              onSaved={async (id, created) => {
                await data.reload();
                // A new widget reopens so its services' tags can be given to groups straight away.
                setEditing(created ? id : undefined);
                setReopened(created);
                setNotice(created ? "Saved. Now choose what each group sees, then save again." : "Saved.");
              }} onCancel={() => { setEditing(undefined); }} />
          )}
          <PackagesCard packages={data.data.packages} onChanged={data.reload} />
        </>
      )}
    </section>
  );
}
