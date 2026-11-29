/**
 * Purpose: The permissions section of a group.
 * Responsibilities: List every permission with its title and description; tick to grant directly, untick to
 *                   revoke; show permissions the group already gets through inheritance (and from where), and
 *                   those included by Full administrator.
 * Public APIs: GroupPermissions
 * Dependencies: react, ../../app/types, ./group-data
 * Notes: Refinements (e.g. "Reset passwords" under "Manage users") are indented under their parent, come with it
 *        when it's granted, and can then be unticked on their own. An inherited permission can't be removed here; change the parent group or the inheritance instead.
 *        Permissions the viewer doesn't hold are locked: you can only grant or revoke what you hold.
 */
import type { JSX } from "react";
import type { GroupSummary } from "../../app/types.js";
import { groupName, permissionSources, viewerHolds, type GroupsData } from "./group-data.js";

interface Props {
  readonly data: GroupsData;
  readonly group: GroupSummary;
  /** The viewer's permissions: only these can be ticked or unticked. */
  readonly held: readonly string[];
  readonly onToggle: (permission: string, grant: boolean) => void;
}

export function GroupPermissions(props: Props): JSX.Element {
  const { data, group } = props;
  const inherited = permissionSources(data, group.id);
  const isAdmin = group.permissions.includes("system.admin") || inherited.has("system.admin");
  return (
    <section className="card wide" aria-label="Permissions">
      <h2>Permissions</h2>
      <p className="muted">What members can do. A group also has every permission of the groups it inherits from.</p>
      <ul className="permission-list">
        {data.permissions.map((permission) => {
          const direct = group.permissions.includes(permission.name);
          const from = inherited.get(permission.name) ?? [];
          const viaAdmin = !direct && from.length === 0 && isAdmin && permission.name !== "system.admin";
          const id = `perm-${group.id}-${permission.name}`;
          const mayChange = viewerHolds(props.held, [permission.name]);
          // A refinement (shown under its parent) only works when the group has the parent.
          const parent = permission.parent;
          const parentMissing = parent !== undefined && !(group.permissions.includes(parent) || inherited.has(parent) || isAdmin);
          return (
            <li key={permission.name} className={`${direct || from.length > 0 || viaAdmin ? "has" : ""}${parent === undefined ? "" : " refinement"}`}>
              <input id={id} type="checkbox" checked={direct || from.length > 0 || viaAdmin} disabled={!mayChange || parentMissing || (!direct && (from.length > 0 || viaAdmin))}
                onChange={(event) => { props.onToggle(permission.name, event.target.checked); }} />
              <div>
                <label htmlFor={id} className="permission-title">{permission.title} <code>{permission.name}</code></label>
                <p className="muted">{permission.description}</p>
                {!direct && from.length > 0 ? <p className="inherited">Inherited from {from.map((source) => groupName(data, source)).join(", ")}</p> : null}
                {viaAdmin ? <p className="inherited">Included in Full administrator</p> : null}
                {parentMissing ? <p className="muted">Grant {data.permissions.find((entry) => entry.name === parent)?.title ?? parent} first; this refines it (and comes with it by default).</p> : null}
                {mayChange ? null : <p className="muted"><i className="fa-solid fa-lock" aria-hidden="true" /> You don't hold this permission, so you can't grant or revoke it.</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
