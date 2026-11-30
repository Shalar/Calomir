/**
 * Purpose: "Why does this user have (or not have) a permission?"
 * Responsibilities: Pick a user and a permission, ask the server to explain, and show each path from the
 *                   user's own group up to the group that grants it.
 * Public APIs: AccessCheck
 * Dependencies: react, ../../api/http, ../../app/types, ./group-data
 * Notes: Needs users.manage to list users; the Groups screen only offers it then.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson } from "../../api/http.js";
import { permissionTitle, type GroupsData } from "./group-data.js";

interface Explanation {
  readonly granted: boolean;
  readonly paths: readonly { readonly groups: readonly { readonly name: string }[]; readonly grantedAs: string; readonly membership: string }[];
}


export function AccessCheck(props: { readonly data: GroupsData }): JSX.Element {
  const { t } = useTranslation();
  const [userId, setUserId] = useState("");
  const [permission, setPermission] = useState("");
  const [result, setResult] = useState<Explanation | string | undefined>(undefined);
  const title = (name: string): string => {
    const found = props.data.permissions.find((entry) => entry.name === name);
    return found === undefined ? name : permissionTitle(found);
  };
  const membership = (source: string): string => (source === "local" ? t("settings.groups.membershipLocal") : source === "idp" ? t("settings.groups.membershipIdp") : source === "guest" ? t("settings.groups.membershipGuest") : source);
  const explain = async (): Promise<void> => {
    try {
      setResult(await getJson<Explanation>(`/api/admin/users/${userId}/explain?permission=${encodeURIComponent(permission)}`));
    } catch (caught: unknown) {
      setResult(errorText(caught));
    }
  };
  return (
    <section className="card wide" aria-label={t("settings.groups.checkAccess")}>
      <h2>{t("settings.groups.checkAccess")}</h2>
      <p className="muted">{t("settings.groups.checkHelp")}</p>
      <div className="row">
        <select aria-label={t("settings.users.user")} value={userId} onChange={(event) => { setUserId(event.target.value); setResult(undefined); }}>
          <option value="">{t("settings.groups.userPlaceholder")}</option>
          {(props.data.users ?? []).map((user) => <option key={user.id} value={user.id}>{user.displayName} ({user.username})</option>)}
        </select>
        <select aria-label={t("settings.groups.permission")} value={permission} onChange={(event) => { setPermission(event.target.value); setResult(undefined); }}>
          <option value="">{t("settings.groups.permissionPlaceholder")}</option>
          {props.data.permissions.map((entry) => <option key={entry.name} value={entry.name}>{permissionTitle(entry)}</option>)}
        </select>
        <button type="button" disabled={userId === "" || permission === ""} onClick={() => { void explain(); }}>{t("settings.groups.explain")}</button>
      </div>
      {result === undefined ? null : typeof result === "string" ? <p className="error" role="alert">{result}</p> : (
        <div role="status">
          <p><strong>{result.granted ? t("settings.groups.granted") : t("settings.groups.notGranted")}</strong>{result.granted ? "" : t("settings.groups.notGrantedWhy")}</p>
          <ul>
            {result.paths.map((path) => (
              <li key={path.groups.map((group) => group.name).join(">")}>
                {path.groups.map((group) => group.name).join(" → ")}{" "}
                <span className="muted">{t("settings.groups.path", { permission: title(path.grantedAs), membership: membership(path.membership) })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
