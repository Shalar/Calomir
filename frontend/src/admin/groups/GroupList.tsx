/**
 * Purpose: The left column of the Groups screen.
 * Responsibilities: Filter and list groups with a short summary, select one, create a new group (the key
 *                   is suggested from the name), and open the access check.
 * Public APIs: GroupList
 * Dependencies: react, ../../app/types, ./group-data
 */
import { useState, type JSX } from "react";
import type { GroupSummary } from "../../app/types.js";
import type { GroupsData } from "./group-data.js";

interface GroupListProps {
  readonly data: GroupsData;
  readonly selectedId: string | undefined;
  readonly onSelect: (id: string) => void;
  readonly onCreate: (key: string, name: string) => Promise<boolean>;
  readonly onCheckAccess: (() => void) | undefined;
}

const slug = (name: string): string => name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64);

function summary(group: GroupSummary): string {
  if (group.key === "guest") {
    return "Signed-out visitors";
  }
  const members = group.members.length;
  const grants = group.permissions.length;
  return `${String(members)} member${members === 1 ? "" : "s"} · ${grants === 0 ? "no permissions" : `${String(grants)} permission${grants === 1 ? "" : "s"}`}`;
}

export function GroupList(props: GroupListProps): JSX.Element {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [key, setKey] = useState<string | undefined>(undefined);
  const shown = props.data.groups.filter((group) => `${group.name} ${group.key}`.toLowerCase().includes(query.trim().toLowerCase()));
  const effectiveKey = key ?? slug(name);
  return (
    <div className="group-list">
      <input type="text" aria-label="Filter groups" placeholder="Filter groups…" value={query} onChange={(event) => { setQuery(event.target.value); }} />
      <ul aria-label="Groups">
        {shown.map((group) => (
          <li key={group.id}>
            <button type="button" className={`group-list-item${group.id === props.selectedId ? " selected" : ""}`} aria-current={group.id === props.selectedId ? "true" : undefined}
              onClick={() => { props.onSelect(group.id); }}>
              <span className="group-list-name">{group.name}{group.builtin ? <span className="badge">built-in</span> : null}</span>
              <span className="muted">{summary(group)}</span>
            </button>
          </li>
        ))}
      </ul>
      {creating ? (
        <form className="group-create" aria-label="New group" onSubmit={(event) => {
          event.preventDefault();
          void props.onCreate(effectiveKey, name.trim()).then((ok) => { if (ok) { setCreating(false); setName(""); setKey(undefined); } });
        }}>
          <label htmlFor="new-group-name">Name</label>
          <input id="new-group-name" type="text" value={name} maxLength={128} onChange={(event) => { setName(event.target.value); }} />
          <label htmlFor="new-group-key">Key <span className="muted">(stable id; lowercase letters, digits, "-")</span></label>
          <input id="new-group-key" type="text" value={effectiveKey} maxLength={64} onChange={(event) => { setKey(event.target.value); }} />
          <div className="row">
            <button type="submit" disabled={name.trim() === "" || effectiveKey === ""}>Create group</button>
            <button type="button" className="secondary" onClick={() => { setCreating(false); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="stack">
          <button type="button" onClick={() => { setCreating(true); }}><i className="fa-solid fa-plus" aria-hidden="true" /> New group</button>
          {props.onCheckAccess === undefined ? null : (
            <button type="button" className="secondary" onClick={props.onCheckAccess}><i className="fa-solid fa-magnifying-glass" aria-hidden="true" /> Check a user's access</button>
          )}
        </div>
      )}
    </div>
  );
}
