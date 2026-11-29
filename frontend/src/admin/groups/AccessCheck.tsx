/**
 * Purpose: "Why does this user have (or not have) a permission?"
 * Responsibilities: Pick a user and a permission, ask the server to explain, and show each path from the
 *                   user's own group up to the group that grants it.
 * Public APIs: AccessCheck
 * Dependencies: react, ../../api/http, ../../app/types, ./group-data
 * Notes: Needs users.manage to list users; the Groups screen only offers it then.
 */
import { useState, type JSX } from "react";
import { errorText, getJson } from "../../api/http.js";
import type { GroupsData } from "./group-data.js";

interface Explanation {
  readonly granted: boolean;
  readonly paths: readonly { readonly groups: readonly { readonly name: string }[]; readonly grantedAs: string; readonly membership: string }[];
}

const MEMBERSHIP: Record<string, string> = { local: "added here", idp: "from the sign-in provider", guest: "signed out" };

export function AccessCheck(props: { readonly data: GroupsData }): JSX.Element {
  const [userId, setUserId] = useState("");
  const [permission, setPermission] = useState("");
  const [result, setResult] = useState<Explanation | string | undefined>(undefined);
  const title = (name: string): string => props.data.permissions.find((entry) => entry.name === name)?.title ?? name;
  const explain = async (): Promise<void> => {
    try {
      setResult(await getJson<Explanation>(`/api/admin/users/${userId}/explain?permission=${encodeURIComponent(permission)}`));
    } catch (caught: unknown) {
      setResult(errorText(caught));
    }
  };
  return (
    <section className="card wide" aria-label="Check a user's access">
      <h2>Check a user's access</h2>
      <p className="muted">Shows why a user has a permission, through which groups.</p>
      <div className="row">
        <select aria-label="User" value={userId} onChange={(event) => { setUserId(event.target.value); setResult(undefined); }}>
          <option value="">User…</option>
          {(props.data.users ?? []).map((user) => <option key={user.id} value={user.id}>{user.displayName} ({user.username})</option>)}
        </select>
        <select aria-label="Permission" value={permission} onChange={(event) => { setPermission(event.target.value); setResult(undefined); }}>
          <option value="">Permission…</option>
          {props.data.permissions.map((entry) => <option key={entry.name} value={entry.name}>{entry.title}</option>)}
        </select>
        <button type="button" disabled={userId === "" || permission === ""} onClick={() => { void explain(); }}>Explain</button>
      </div>
      {result === undefined ? null : typeof result === "string" ? <p className="error" role="alert">{result}</p> : (
        <div role="status">
          <p><strong>{result.granted ? "Granted" : "Not granted"}</strong>{result.granted ? "" : ": no group of theirs grants it."}</p>
          <ul>
            {result.paths.map((path) => (
              <li key={path.groups.map((group) => group.name).join(">")}>
                {path.groups.map((group) => group.name).join(" → ")}{" "}
                <span className="muted">({title(path.grantedAs)}; member {MEMBERSHIP[path.membership] ?? path.membership})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
