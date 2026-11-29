/**
 * Purpose: Admin page for user accounts.
 * Responsibilities: List users, create local users (with an optional email), edit a local user's name and
 *                   email, enable/disable, set a local password, reset MFA, delete.
 * Public APIs: UsersPage
 * Dependencies: ../ui/PasswordInput, ../api/http, ./use-resource, ../app/types
 * Notes: IdP users are created at first sign-in; their name, email and groups come from the IdP, so only
 *        local users can be edited here. Local users' emails are unique (the server checks).
 */
import { useCallback, useState, type JSX } from "react";
import { deleteJson, getJson, patchJson, postJson, putJson } from "../api/http.js";
import type { UserView } from "../app/types.js";
import { useResource } from "./use-resource.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { StrengthMeter } from "../ui/StrengthMeter.js";

interface Draft {
  readonly userId: string;
  readonly displayName: string;
  readonly email: string;
}

/** `canResetPasswords`: the viewer holds users.manage.passwords (the server checks it too). */
export function UsersPage(props: { readonly canResetPasswords: boolean }): JSX.Element {
  const users = useResource(useCallback(() => getJson<UserView[]>("/api/admin/users"), []));
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<Draft | undefined>(undefined);

  const saveDraft = (current: Draft): void => {
    const body = { displayName: current.displayName.trim(), email: current.email.trim() === "" ? null : current.email.trim() };
    void users.act(() => patchJson(`/api/admin/users/${current.userId}`, body)).then((ok) => { if (ok) { setDraft(undefined); } });
  };

  return (
    <section className="page">
      <h1>Users</h1>
      {users.error === undefined ? null : <p className="error" role="alert">{users.error}</p>}
      <form className="row" aria-label="New local user" onSubmit={(event) => {
        event.preventDefault();
        const body = { username, password, ...(email.trim() === "" ? {} : { email: email.trim() }) };
        void users.act(() => postJson("/api/admin/users", body)).then((ok) => { if (ok) { setUsername(""); setEmail(""); setPassword(""); } });
      }}>
        <input aria-label="New username" placeholder="Username" type="text" value={username} onChange={(event) => { setUsername(event.target.value); }} />
        <input aria-label="New user's email" placeholder="Email (optional)" type="email" autoComplete="off" value={email} onChange={(event) => { setEmail(event.target.value); }} />
        <PasswordInput label="New user's password" placeholder="Password" autoComplete="new-password" value={password} onChange={setPassword} />
        <button type="submit" disabled={username.trim() === "" || password === ""}>Add local user</button>
      </form>
      <StrengthMeter password={password} userInputs={[username]} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>User</th><th>Source</th><th>Sign-in</th><th>Actions</th></tr></thead>
          <tbody>
            {(users.data ?? []).map((user) => (
              <tr key={user.id}>
                <td>
                  {draft?.userId === user.id ? (
                    <form className="row" aria-label={`Edit ${user.username}`} onSubmit={(event) => { event.preventDefault(); saveDraft(draft); }}>
                      <input aria-label="Display name" type="text" value={draft.displayName} onChange={(event) => { setDraft({ ...draft, displayName: event.target.value }); }} />
                      <input aria-label="Email" type="email" placeholder="No email" value={draft.email} onChange={(event) => { setDraft({ ...draft, email: event.target.value }); }} />
                      <button type="submit" disabled={draft.displayName.trim() === ""}>Save</button>
                      <button type="button" className="secondary" onClick={() => { setDraft(undefined); }}>Cancel</button>
                    </form>
                  ) : (
                    <><strong>{user.displayName}</strong> <span className="muted">{user.username}{user.email === null ? "" : ` · ${user.email}`}</span></>
                  )}
                </td>
                <td>{user.source}</td>
                <td>{user.disabled ? "Disabled" : [user.hasPassword ? "password" : "no password", user.mfaEnabled ? "MFA" : null].filter(Boolean).join(", ")}</td>
                <td className="row">
                  {user.source !== "local" || draft?.userId === user.id ? null : (
                    <button type="button" className="secondary" onClick={() => { setDraft({ userId: user.id, displayName: user.displayName, email: user.email ?? "" }); }}>Edit</button>
                  )}
                  <button type="button" className="secondary" onClick={() => { void users.act(() => patchJson(`/api/admin/users/${user.id}`, { disabled: !user.disabled })); }}>
                    {user.disabled ? "Enable" : "Disable"}
                  </button>
                  {user.source !== "local" || !props.canResetPasswords ? null : (
                    <button type="button" className="secondary" onClick={() => {
                      const next = window.prompt(`New password for ${user.username}`);
                      if (next !== null && next !== "") {
                        void users.act(() => putJson(`/api/admin/users/${user.id}/password`, { password: next }));
                      }
                    }}>Set password</button>
                  )}
                  {!user.mfaEnabled || !props.canResetPasswords ? null : <button type="button" className="secondary" onClick={() => { void users.act(() => deleteJson(`/api/admin/users/${user.id}/mfa`)); }}>Reset MFA</button>}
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
