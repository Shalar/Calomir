/**
 * Purpose: The members section of a group.
 * Responsibilities: List members with where the membership comes from, add local members, and remove them.
 * Public APIs: GroupMembers
 * Dependencies: react, ../../app/types, ./group-data
 * Notes: Memberships from a sign-in provider follow the provider's group mappings and can't be removed here.
 *        Without users.manage the viewer can't list users, so members show by id and can't be added.
 */
import { useState, type JSX } from "react";
import type { GroupSummary } from "../../app/types.js";
import type { GroupsData } from "./group-data.js";

interface Props {
  readonly data: GroupsData;
  readonly group: GroupSummary;
  /** False when the group carries permissions the viewer doesn't hold. */
  readonly canAdd: boolean;
  readonly onAdd: (userId: string) => void;
  readonly onRemove: (userId: string) => void;
}

export function GroupMembers(props: Props): JSX.Element {
  const { data, group } = props;
  const [userId, setUserId] = useState("");
  const user = (id: string): { name: string; detail: string } => {
    const found = data.users?.find((entry) => entry.id === id);
    return found === undefined ? { name: id, detail: "" } : { name: found.displayName, detail: found.username };
  };
  const candidates = (data.users ?? []).filter((entry) => !group.members.some((member) => member.userId === entry.id && member.source === "local"));
  return (
    <section className="card wide" aria-label="Members">
      <h2>Members</h2>
      {group.members.length === 0 ? <p className="muted">No members yet.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>User</th><th>Membership</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {group.members.map((member) => {
                const shown = user(member.userId);
                return (
                  <tr key={`${member.userId}:${member.source}`}>
                    <td>{shown.name} {shown.detail === "" ? null : <span className="muted">({shown.detail})</span>}</td>
                    <td>{member.source === "idp" ? "From sign-in provider" : "Added here"}</td>
                    <td>{member.source === "idp" ? null : (
                      <button type="button" className="secondary small" aria-label={`Remove ${shown.name} from ${group.name}`} onClick={() => { props.onRemove(member.userId); }}>Remove</button>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!props.canAdd ? <p className="muted"><i className="fa-solid fa-lock" aria-hidden="true" /> This group has permissions you don't hold, so you can't add members to it.</p>
        : data.users === undefined ? <p className="muted">Adding members needs the Manage users permission.</p> : (
        <div className="row">
          <select aria-label={`Add a member to ${group.name}`} value={userId} onChange={(event) => { setUserId(event.target.value); }}>
            <option value="">Add a member…</option>
            {candidates.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName} ({entry.username})</option>)}
          </select>
          <button type="button" className="secondary" disabled={userId === ""} onClick={() => { props.onAdd(userId); setUserId(""); }}>Add</button>
        </div>
      )}
    </section>
  );
}
