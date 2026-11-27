/**
 * Purpose: Admin page for user accounts.
 * Responsibilities: List users, create local users, enable/disable, set a local password, reset MFA, delete.
 * Public APIs: UsersPage
 * Dependencies: ../api/http, ./use-resource, ../app/types
 * Notes: IdP users are created at first sign-in; their groups come from the IdP.
 */
import { useCallback, useState, type JSX } from "react";
import { deleteJson, getJson, patchJson, postJson, putJson } from "../api/http.js";
import type { UserView } from "../app/types.js";
import { useResource } from "./use-resource.js";

export function UsersPage(): JSX.Element {
  const users = useResource(useCallback(() => getJson<UserView[]>("/api/admin/users"), []));
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | undefined>(undefined);

  return (
    <section className="page">
      <h1>Users</h1>
      {users.error === undefined ? null : <p className="error" role="alert">{users.error}</p>}
      <form className="row" aria-label="New local user" onSubmit={(event) => {
        event.preventDefault();
        void users.act(() => postJson("/api/admin/users", { username, password })).then((ok) => { if (ok) { setUsername(""); setPassword(""); } });
      }}>
        <input aria-label="New username" placeholder="Username" type="text" value={username} onChange={(event) => { setUsername(event.target.value); }} />
        <input aria-label="New user's password" placeholder="Password" type="password" autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); }} />
        <button type="submit" disabled={username.trim() === "" || password === ""}>Add local user</button>
      </form>
      <div className="table-wrap">
        <table>
          <thead><tr><th>User</th><th>Source</th><th>Sign-in</th><th>Actions</th></tr></thead>
          <tbody>
            {(users.data ?? []).map((user) => (
              <tr key={user.id}>
                <td><strong>{user.displayName}</strong> <span className="muted">{user.username}{user.email === null ? "" : ` · ${user.email}`}</span></td>
                <td>{user.source}</td>
                <td>{user.disabled ? "Disabled" : [user.hasPassword ? "password" : "no password", user.mfaEnabled ? "MFA" : null].filter(Boolean).join(", ")}</td>
                <td className="row">
                  <button type="button" className="secondary" onClick={() => { void users.act(() => patchJson(`/api/admin/users/${user.id}`, { disabled: !user.disabled })); }}>
                    {user.disabled ? "Enable" : "Disable"}
                  </button>
                  {user.source !== "local" ? null : (
                    <button type="button" className="secondary" onClick={() => {
                      const next = window.prompt(`New password for ${user.username}`);
                      if (next !== null && next !== "") {
                        void users.act(() => putJson(`/api/admin/users/${user.id}/password`, { password: next }));
                      }
                    }}>Set password</button>
                  )}
                  {!user.mfaEnabled ? null : <button type="button" className="secondary" onClick={() => { void users.act(() => deleteJson(`/api/admin/users/${user.id}/mfa`)); }}>Reset MFA</button>}
                  {confirmDelete === user.id
                    ? <button type="button" onClick={() => { setConfirmDelete(undefined); void users.act(() => deleteJson(`/api/admin/users/${user.id}`)); }}>Confirm delete</button>
                    : <button type="button" className="secondary" onClick={() => { setConfirmDelete(user.id); }}>Delete</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
