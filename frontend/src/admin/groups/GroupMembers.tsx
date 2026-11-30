/**
 * Purpose: The members section of a group.
 * Responsibilities: List members with where the membership comes from, add local members, and remove them.
 * Public APIs: GroupMembers
 * Dependencies: react, ../../app/types, ./group-data
 * Notes: Memberships from a sign-in provider follow the provider's group mappings and can't be removed here.
 *        Without users.manage the viewer can't list users, so members show by id and can't be added.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
  const { data, group } = props;
  const [userId, setUserId] = useState("");
  const user = (id: string): { name: string; detail: string } => {
    const found = data.users?.find((entry) => entry.id === id);
    return found === undefined ? { name: id, detail: "" } : { name: found.displayName, detail: found.username };
  };
  const candidates = (data.users ?? []).filter((entry) => !group.members.some((member) => member.userId === entry.id && member.source === "local"));
  return (
    <section className="card wide" aria-label={t("settings.groups.membersTitle")}>
      <h2>{t("settings.groups.membersTitle")}</h2>
      {group.members.length === 0 ? <p className="muted">{t("settings.groups.noMembers")}</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">{t("settings.users.user")}</th><th scope="col">{t("settings.groups.membership")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
            <tbody>
              {group.members.map((member) => {
                const shown = user(member.userId);
                return (
                  <tr key={`${member.userId}:${member.source}`}>
                    <td>{shown.name} {shown.detail === "" ? null : <span className="muted">({shown.detail})</span>}</td>
                    <td>{member.source === "idp" ? t("settings.groups.fromProvider") : t("settings.groups.addedHere")}</td>
                    <td>{member.source === "idp" ? null : (
                      <button type="button" className="secondary small" aria-label={t("settings.groups.removeMember", { name: shown.name, group: group.name })} onClick={() => { props.onRemove(member.userId); }}>{t("common.remove")}</button>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!props.canAdd ? <p className="muted"><i className="fa-solid fa-lock" aria-hidden="true" /> {t("settings.groups.cantAddMembers")}</p>
        : data.users === undefined ? <p className="muted">{t("settings.groups.needsUsersManage")}</p> : (
        <div className="row">
          <select aria-label={t("settings.groups.addMember", { name: group.name })} value={userId} onChange={(event) => { setUserId(event.target.value); }}>
            <option value="">{t("settings.groups.addMemberPlaceholder")}</option>
            {candidates.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName} ({entry.username})</option>)}
          </select>
          <button type="button" className="secondary" disabled={userId === ""} onClick={() => { props.onAdd(userId); setUserId(""); }}>{t("common.add")}</button>
        </div>
      )}
    </section>
  );
}
