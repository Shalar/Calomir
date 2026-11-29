/**
 * Purpose: The password policy section of a group.
 * Responsibilities: Turn a stricter password policy for the group's members on or off and edit it.
 * Public APIs: GroupPolicy
 * Dependencies: react, ../../app/types, ../../ui/PolicyFields
 * Notes: A member must meet the strictest rule among the default policy and every group they're in,
 *        inherited groups included. The rules apply when a password is set or changed.
 */
import { useEffect, useState, type JSX } from "react";
import type { GroupSummary, PasswordPolicy } from "../../app/types.js";
import { describePolicy, PolicyFields } from "../../ui/PolicyFields.js";

interface Props {
  readonly group: GroupSummary;
  readonly policy: PasswordPolicy | undefined;
  readonly defaultPolicy: PasswordPolicy;
  readonly onSave: (policy: PasswordPolicy) => Promise<boolean>;
  readonly onRemove: () => void;
}

export function GroupPolicy(props: Props): JSX.Element {
  const [draft, setDraft] = useState<PasswordPolicy | undefined>(props.policy);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setDraft(props.policy); setSaved(false); }, [props.policy, props.group.id]);
  return (
    <section className="card wide" aria-label="Password policy">
      <h2>Password policy</h2>
      <p className="muted">
        Default for everyone: {describePolicy(props.defaultPolicy)} A group can require more. Members must meet the strictest rule
        from all their groups (including inherited ones), checked whenever a password is set or changed.
      </p>
      {draft === undefined ? (
        <button type="button" className="secondary" onClick={() => { setDraft({ ...props.defaultPolicy }); }}>Require a stricter policy for {props.group.name}</button>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); setSaved(false); void props.onSave(draft).then(setSaved); }}>
          <PolicyFields idPrefix={`group-${props.group.id}`} policy={draft} onChange={setDraft} />
          <div className="row">
            <button type="submit">Save policy</button>
            {props.policy === undefined
              ? <button type="button" className="secondary" onClick={() => { setDraft(undefined); }}>Cancel</button>
              : <button type="button" className="secondary" onClick={props.onRemove}>Remove policy</button>}
            {saved ? <span role="status" className="muted">Saved.</span> : null}
          </div>
        </form>
      )}
    </section>
  );
}
