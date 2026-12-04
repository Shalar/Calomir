/**
 * Purpose: Settings → Users & Groups → Groups: the permission graph, one group at a time.
 * Responsibilities: Load the data, keep the selected group in the URL (?group=<id>, or ?check for the
 *                   access check, or ?view=outline / ?view=graph for those views), and run every change through
 *                   the API, then reload.
 * Public APIs: GroupsPage
 * Dependencies: react-i18next, react, react-router, ../../api/http, ../use-resource, ./*
 * Notes: The server rejects cycles, unknown permissions and anything touching Guest; its message is shown.
 *        Below Full administrator, choices that would hand out permissions the viewer lacks are disabled
 *        or left out (the server refuses them anyway).
 *        The Graph view is experimental and frozen: offered only when the server says
 *        CALOMIR_EXPERIMENTAL_GROUP_GRAPH is on. Outline is the supported view of the whole inheritance.
 *        docs/permissions.md explains every permission and how groups combine.
 */
import { useCallback, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { deleteJson, patchJson, postJson, putJson } from "../../api/http.js";
import type { PasswordPolicy } from "../../app/types.js";
import { useResource } from "../use-resource.js";
import { AccessCheck } from "./AccessCheck.js";
import { carriedBy, loadGroupsData, viewerHolds } from "./group-data.js";
import { GroupGraph } from "./GroupGraph.js";
import { GroupHeader } from "./GroupHeader.js";
import { GroupInheritance } from "./GroupInheritance.js";
import { GroupOutline } from "./GroupOutline.js";
import { GroupList } from "./GroupList.js";
import { GroupMembers } from "./GroupMembers.js";
import { GroupPermissions } from "./GroupPermissions.js";
import { GroupPolicy } from "./GroupPolicy.js";

/** `held`: the viewer's own permissions; below Full administrator they can only hand out (or revoke) these. */
export function GroupsPage(props: { readonly held: readonly string[] }): JSX.Element {
  const { t } = useTranslation();
  const resource = useResource(useCallback(loadGroupsData, []));
  const [params, setParams] = useSearchParams();
  const data = resource.data;
  const checking = params.has("check");
  const graphEnabled = data?.graphEnabled === true;
  const view = params.get("view");
  const graph = graphEnabled && view === "graph";
  const outline = view === "outline";
  const list = !graph && !outline;
  const selected = data?.groups.find((group) => group.id === params.get("group")) ?? (checking ? undefined : data?.groups.find((group) => group.key !== "guest") ?? data?.groups[0]);
  const select = (id: string): void => { setParams({ group: id }); };
  const base = selected === undefined ? "" : `/api/admin/groups/${selected.id}`;

  return (
    <section className="page groups-page">
      <h1>{t("settings.pages.groups")}</h1>
      <p className="muted">{t("settings.groups.intro")}</p>
      {resource.error === undefined ? null : <p className="error" role="alert">{resource.error}</p>}
      <div className="row view-switch" role="group" aria-label={t("settings.groups.view")}>
        <button type="button" className={list ? "" : "secondary"} aria-pressed={list} onClick={() => { setParams(selected === undefined ? {} : { group: selected.id }); }}>{t("settings.groups.viewList")}</button>
        <button type="button" className={outline ? "" : "secondary"} aria-pressed={outline} onClick={() => { setParams({ view: "outline" }); }}>{t("settings.groups.viewOutline")}</button>
        {graphEnabled ? <button type="button" className={graph ? "" : "secondary"} aria-pressed={graph} onClick={() => { setParams({ view: "graph" }); }}>{t("settings.groups.viewGraph")}</button> : null}
      </div>
      {data !== undefined && graph ? <GroupGraph groups={data.groups} onOpen={select} /> : null}
      {data !== undefined && outline ? (
        <GroupOutline groups={data.groups} onOpen={select} editing={{
          data, held: props.held,
          onAdd: async (child, parent) => resource.attempt(() => putJson(`/api/admin/groups/${child}/parents/${parent}`, {})),
          onRemove: async (child, parent) => resource.attempt(() => deleteJson(`/api/admin/groups/${child}/parents/${parent}`)),
        }} />
      ) : null}
      {data === undefined || !list ? null : (
        <div className="master-detail">
          <GroupList data={data} selectedId={checking ? undefined : selected?.id} onSelect={select}
            onCreate={async (key, name) => {
              let created: string | undefined;
              const failed = await resource.tryRun(async () => { created = (await postJson<{ id: string }>("/api/admin/groups", { key, name })).id; });
              if (failed === undefined && created !== undefined) {
                select(created);
              }
              return failed;
            }}
            onCheckAccess={data.users === undefined ? undefined : (): void => { setParams({ check: "" }); }} />
          <div className="detail">
            {checking ? <AccessCheck data={data} /> : selected === undefined ? null : (
              <>
                <GroupHeader group={selected} canDelete={viewerHolds(props.held, carriedBy(data, selected.id))}
                  onRename={async (name, description) => resource.attempt(() => patchJson(base, { name, ...(description === "" ? {} : { description }) }))}
                  onDelete={async () => {
                    const failed = await resource.attempt(() => deleteJson(base));
                    if (failed === undefined) {
                      setParams({});
                    }
                    return failed;
                  }} />
                <GroupPermissions data={data} group={selected} held={props.held}
                  onToggle={(permission, grant) => { void resource.act(() => (grant ? putJson(`${base}/permissions/${permission}`, {}) : deleteJson(`${base}/permissions/${permission}`))); }} />
                {selected.key === "guest" ? null : (
                  <>
                    <GroupInheritance data={data} group={selected} held={props.held} onSelect={select}
                      onAddParent={(parent) => { void resource.act(() => putJson(`${base}/parents/${parent}`, {})); }}
                      onRemoveParent={(parent) => { void resource.act(() => deleteJson(`${base}/parents/${parent}`)); }} />
                    <GroupMembers data={data} group={selected} canAdd={viewerHolds(props.held, carriedBy(data, selected.id))}
                      onAdd={(userId) => { void resource.act(() => putJson(`${base}/members/${userId}`, {})); }}
                      onRemove={(userId) => { void resource.act(() => deleteJson(`${base}/members/${userId}`)); }} />
                    {data.policies === undefined || data.defaultPolicy === undefined ? null : (
                      <GroupPolicy group={selected} policy={data.policies.get(selected.id)} defaultPolicy={data.defaultPolicy}
                        onSave={async (policy: PasswordPolicy) => resource.act(() => putJson(`/api/admin/password-policy/groups/${selected.id}`, policy))}
                        onRemove={() => { void resource.act(() => deleteJson(`/api/admin/password-policy/groups/${selected.id}`)); }} />
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
