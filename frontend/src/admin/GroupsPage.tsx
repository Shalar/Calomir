/**
 * Purpose: Admin page for groups and the permission graph.
 * Responsibilities: List and create groups; per group edit parents (DAG edges), permission grants and local
 *                   members; delete non-built-in groups; explain why a user has (or lacks) a permission.
 * Public APIs: GroupsPage
 * Dependencies: ../api/http, ./use-resource, ../app/types
 * Notes: The server rejects cycles and unknown permissions; errors from it are shown as they come back.
 *        IdP memberships (source "idp") are managed by the provider's group mappings, not here.
 */
import { useCallback, useState, type JSX } from "react";
import { deleteJson, errorText, getJson, postJson, putJson } from "../api/http.js";
import type { GroupSummary, UserView } from "../app/types.js";
import { useResource } from "./use-resource.js";

interface GroupsData {
  readonly groups: readonly GroupSummary[];
  readonly permissions: readonly string[];
  /** Undefined when the viewer lacks users.manage; members are then shown by id. */
  readonly users: readonly UserView[] | undefined;
}

interface Explanation {
  readonly granted: boolean;
  readonly paths: readonly { readonly groups: readonly { readonly name: string }[]; readonly grantedAs: string; readonly membership: string }[];
}

async function loadAll(): Promise<GroupsData> {
  const [groups, permissions, users] = await Promise.all([
    getJson<GroupSummary[]>("/api/admin/groups"),
    getJson<string[]>("/api/admin/permissions"),
    getJson<UserView[]>("/api/admin/users").catch(() => undefined),
  ]);
  return { groups, permissions, users };
}

export function GroupsPage(): JSX.Element {
  const resource = useResource(useCallback(loadAll, []));
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const data = resource.data;

  return (
    <section className="page">
      <h1>Groups</h1>
      <p className="muted">A group inherits every permission of its parents. Everyone, signed in or not, is in Guest.</p>
      {resource.error === undefined ? null : <p className="error" role="alert">{resource.error}</p>}
      <form className="row" aria-label="New group" onSubmit={(event) => {
        event.preventDefault();
        void resource.act(() => postJson("/api/admin/groups", { key, name })).then((ok) => { if (ok) { setKey(""); setName(""); } });
      }}>
        <input aria-label="Group key" placeholder="key (e.g. ops)" type="text" value={key} onChange={(event) => { setKey(event.target.value); }} />
        <input aria-label="Group name" placeholder="Name" type="text" value={name} onChange={(event) => { setName(event.target.value); }} />
        <button type="submit" disabled={key.trim() === "" || name.trim() === ""}>Add group</button>
      </form>
      {data === undefined ? null : data.groups.map((group) => (
        <GroupCard key={group.id} group={group} data={data} act={resource.act} />
      ))}
      {data === undefined ? null : <ExplainPanel data={data} />}
    </section>
  );
}

function GroupCard(props: { readonly group: GroupSummary; readonly data: GroupsData; readonly act: (work: () => Promise<unknown>) => Promise<boolean> }): JSX.Element {
  const { group, data, act } = props;
  const [parent, setParent] = useState("");
  const [member, setMember] = useState("");
  const groupName = (id: string): string => data.groups.find((entry) => entry.id === id)?.name ?? id;
  const userName = (id: string): string => data.users?.find((entry) => entry.id === id)?.username ?? id;
  const base = `/api/admin/groups/${group.id}`;

  return (
    <article className="card wide" aria-label={`Group ${group.name}`}>
      <h2>{group.name} <span className="muted">({group.key}{group.builtin ? ", built-in" : ""})</span></h2>
      <h3>Parents</h3>
      <ul className="chips">
        {group.parents.map((id) => (
          <li key={id}>{groupName(id)} <button type="button" className="link" aria-label={`Remove parent ${groupName(id)}`} onClick={() => { void act(() => deleteJson(`${base}/parents/${id}`)); }}>×</button></li>
        ))}
      </ul>
      <div className="row">
        <select aria-label={`Add parent to ${group.name}`} value={parent} onChange={(event) => { setParent(event.target.value); }}>
          <option value="">Add a parent…</option>
          {data.groups.filter((entry) => entry.id !== group.id && !group.parents.includes(entry.id)).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        <button type="button" className="secondary" disabled={parent === ""} onClick={() => { void act(() => putJson(`${base}/parents/${parent}`, {})).then(() => { setParent(""); }); }}>Add</button>
      </div>
      <h3>Permissions</h3>
      <div className="row">
        {data.permissions.map((permission) => (
          <label key={permission} className="inline">
            <input type="checkbox" checked={group.permissions.includes(permission)} onChange={(event) => {
              void act(() => (event.target.checked ? putJson(`${base}/permissions/${permission}`, {}) : deleteJson(`${base}/permissions/${permission}`)));
            }} /> {permission}
          </label>
        ))}
      </div>
      {group.key === "guest" ? null : (
        <>
          <h3>Members</h3>
          <ul className="chips">
            {group.members.map((entry) => (
              <li key={entry.userId}>
                {userName(entry.userId)}{entry.source === "idp" ? " (from IdP)" : ""}
                {entry.source === "idp" ? null : <button type="button" className="link" aria-label={`Remove ${userName(entry.userId)}`} onClick={() => { void act(() => deleteJson(`${base}/members/${entry.userId}`)); }}>×</button>}
              </li>
            ))}
          </ul>
          {data.users === undefined ? null : (
            <div className="row">
              <select aria-label={`Add member to ${group.name}`} value={member} onChange={(event) => { setMember(event.target.value); }}>
                <option value="">Add a member…</option>
                {data.users.filter((user) => !group.members.some((entry) => entry.userId === user.id)).map((user) => <option key={user.id} value={user.id}>{user.username}</option>)}
              </select>
              <button type="button" className="secondary" disabled={member === ""} onClick={() => { void act(() => putJson(`${base}/members/${member}`, {})).then(() => { setMember(""); }); }}>Add</button>
            </div>
          )}
        </>
      )}
      {group.builtin ? null : <button type="button" className="secondary" onClick={() => { void act(() => deleteJson(base)); }}>Delete group</button>}
    </article>
  );
}

function ExplainPanel(props: { readonly data: GroupsData }): JSX.Element | null {
  const [userId, setUserId] = useState("");
  const [permission, setPermission] = useState("");
  const [result, setResult] = useState<Explanation | string | undefined>(undefined);
  if (props.data.users === undefined) {
    return null;
  }
  const explain = async (): Promise<void> => {
    try {
      setResult(await getJson<Explanation>(`/api/admin/users/${userId}/explain?permission=${encodeURIComponent(permission)}`));
    } catch (caught: unknown) {
      setResult(errorText(caught));
    }
  };
  return (
    <article className="card wide" aria-label="Explain a permission">
      <h2>Why does a user have a permission?</h2>
      <div className="row">
        <select aria-label="User" value={userId} onChange={(event) => { setUserId(event.target.value); }}>
          <option value="">User…</option>
          {props.data.users.map((user) => <option key={user.id} value={user.id}>{user.username}</option>)}
        </select>
        <select aria-label="Permission" value={permission} onChange={(event) => { setPermission(event.target.value); }}>
          <option value="">Permission…</option>
          {props.data.permissions.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
        </select>
        <button type="button" disabled={userId === "" || permission === ""} onClick={() => { void explain(); }}>Explain</button>
      </div>
      {result === undefined ? null : typeof result === "string" ? <p className="error" role="alert">{result}</p> : (
        <div role="status">
          <p>{result.granted ? "Granted" : "Not granted"}</p>
          <ul>
            {result.paths.map((path) => (
              <li key={path.groups.map((group) => group.name).join(">")}>
                {path.groups.map((group) => group.name).join(" → ")} <span className="muted">({path.grantedAs}, via {path.membership} membership)</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}
