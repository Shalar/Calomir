/**
 * Purpose: The password policy section of a group.
 * Responsibilities: Turn a stricter password policy for the group's members on or off and edit it.
 * Public APIs: GroupPolicy
 * Dependencies: react, ../../app/types, ../../ui/PolicyFields
 * Notes: A member must meet the strictest rule among the default policy and every group they're in,
 *        inherited groups included. The rules apply when a password is set or changed.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { GroupSummary, PasswordPolicy } from "../../app/types.js";
import { describePolicy, PolicyFields } from "../../ui/PolicyFields.js";
import { SaveStatus } from "../../ui/SaveStatus.js";

interface Props {
  readonly group: GroupSummary;
  readonly policy: PasswordPolicy | undefined;
  readonly defaultPolicy: PasswordPolicy;
  readonly onSave: (policy: PasswordPolicy) => Promise<boolean>;
  readonly onRemove: () => void;
}

export function GroupPolicy(props: Props): JSX.Element {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<PasswordPolicy | undefined>(props.policy);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setDraft(props.policy); setSaved(false); }, [props.policy, props.group.id]);
  return (
    <section className="card wide" aria-label={t("settings.groups.policyTitle")}>
      <h2>{t("settings.groups.policyTitle")}</h2>
      <p className="muted">{t("settings.groups.policyHelp", { policy: describePolicy(props.defaultPolicy, t) })}</p>
      {draft === undefined ? (
        <button type="button" className="secondary" onClick={() => { setDraft({ ...props.defaultPolicy }); }}>{t("settings.groups.stricter", { name: props.group.name })}</button>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); setSaved(false); void props.onSave(draft).then(setSaved); }}>
          <PolicyFields idPrefix={`group-${props.group.id}`} policy={draft} onChange={(next) => { setDraft(next); setSaved(false); }} />
          <div className="row">
            <button type="submit">{t("common.save")}</button>
            {props.policy === undefined
              ? <button type="button" className="secondary" onClick={() => { setDraft(undefined); }}>{t("common.cancel")}</button>
              : <button type="button" className="secondary" onClick={props.onRemove}>{t("settings.groups.removePolicy")}</button>}
            <SaveStatus shown={saved} />
          </div>
        </form>
      )}
    </section>
  );
}
