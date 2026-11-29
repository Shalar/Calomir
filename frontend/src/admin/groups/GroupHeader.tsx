/**
 * Purpose: The top of a group's detail panel.
 * Responsibilities: Show name, key and description; rename or re-describe; delete with confirmation
 *                   (built-in groups can't be deleted); explain Guest.
 * Public APIs: GroupHeader
 * Dependencies: react, ../../app/types
 */
import { useEffect, useState, type JSX } from "react";
import type { GroupSummary } from "../../app/types.js";

interface Props {
  readonly group: GroupSummary;
  /** False when the group carries permissions the viewer doesn't hold. */
  readonly canDelete: boolean;
  readonly onRename: (name: string, description: string) => Promise<boolean>;
  readonly onDelete: () => void;
}

export function GroupHeader(props: Props): JSX.Element {
  const { group } = props;
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? "");
  useEffect(() => { setEditing(false); setConfirming(false); setName(group.name); setDescription(group.description ?? ""); }, [group]);
  return (
    <header className="group-header">
      {editing ? (
        <form className="stack" aria-label="Rename group" onSubmit={(event) => {
          event.preventDefault();
          void props.onRename(name.trim(), description.trim()).then((ok) => { if (ok) { setEditing(false); } });
        }}>
          <label htmlFor="group-name">Name</label>
          <input id="group-name" type="text" value={name} maxLength={128} onChange={(event) => { setName(event.target.value); }} />
          <label htmlFor="group-description">Description</label>
          <input id="group-description" type="text" value={description} maxLength={512} onChange={(event) => { setDescription(event.target.value); }} />
          <div className="row">
            <button type="submit" disabled={name.trim() === ""}>Save</button>
            <button type="button" className="secondary" onClick={() => { setEditing(false); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="group-title">
          <div>
            <h2>{group.name} {group.builtin ? <span className="badge">built-in</span> : null}</h2>
            <p className="muted"><code>{group.key}</code>{group.description === null || group.description === "" ? "" : ` · ${group.description}`}</p>
          </div>
          <div className="row">
            <button type="button" className="secondary" onClick={() => { setEditing(true); }}>Rename</button>
            {group.builtin || !props.canDelete ? null : confirming ? (
              <>
                <span>Delete {group.name}? Members lose its permissions.</span>
                <button type="button" className="danger" onClick={props.onDelete}>Delete</button>
                <button type="button" className="secondary" onClick={() => { setConfirming(false); }}>Keep</button>
              </>
            ) : <button type="button" className="secondary" onClick={() => { setConfirming(true); }}>Delete group</button>}
          </div>
        </div>
      )}
      {group.key === "guest" ? (
        <p className="info">Guest stands for signed-out visitors. Its permissions (and menu items allowed for Guest) apply only to them: signed-in users never get them. It has no members, takes no part in inheritance and has no password policy.</p>
      ) : null}
      {group.key === "administrators" ? <p className="info">Members have Full administrator. Recovery links from the host command are issued to members of this group.</p> : null}
    </header>
  );
}
