/**
 * Purpose: Setup screen that creates the first administrator.
 * Responsibilities: Collect username, optional name and email, and a password that meets the policy
 *                   (optional when single-user mode is enabled in the config file).
 * Public APIs: AdminStep
 * Dependencies: ./setup-api, ../api/http
 * Notes: The server enforces the policy; this screen only shows the rules it returns.
 */
import { useState, type JSX } from "react";
import { ApiError } from "../api/http.js";
import type { SetupApi, SetupStatus } from "./setup-api.js";

export function AdminStep(props: { readonly api: SetupApi; readonly status: SetupStatus; readonly onDone: () => void }): JSX.Element {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [issues, setIssues] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    if (password !== confirm) {
      setIssues(["The passwords don't match."]);
      return;
    }
    setBusy(true);
    try {
      await props.api.createAdmin({
        username: username.trim(),
        ...(password === "" ? {} : { password }),
        ...(displayName.trim() === "" ? {} : { displayName: displayName.trim() }),
        ...(email.trim() === "" ? {} : { email: email.trim() }),
      });
      props.onDone();
    } catch (caught: unknown) {
      setIssues(caught instanceof ApiError ? [caught.message, ...caught.issues] : ["Something went wrong."]);
    } finally {
      setBusy(false);
    }
  };

  const minLength = props.status.passwordPolicy?.minLength ?? 12;
  const optional = props.status.passwordOptional;
  return (
    <main className="center">
      <form className="card" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <h1>First administrator</h1>
        <p className="muted">This account can manage everything. It can only be created once.</p>
        <label htmlFor="username">Username</label>
        <input id="username" type="text" autoComplete="username" value={username} onChange={(event) => { setUsername(event.target.value); }} />
        <label htmlFor="displayName">Display name (optional)</label>
        <input id="displayName" type="text" value={displayName} onChange={(event) => { setDisplayName(event.target.value); }} />
        <label htmlFor="email">Email (optional)</label>
        <input id="email" type="email" autoComplete="email" value={email} onChange={(event) => { setEmail(event.target.value); }} />
        <label htmlFor="password">Password (at least {minLength} characters{optional ? "; optional in single-user mode" : ""})</label>
        <input id="password" type="password" autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); }} />
        <label htmlFor="confirm">Confirm password</label>
        <input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(event) => { setConfirm(event.target.value); }} />
        {issues.length === 0 ? null : <ul className="error" role="alert">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
        <button type="submit" disabled={busy || username.trim() === "" || (password === "" && !optional)}>Create administrator</button>
      </form>
    </main>
  );
}
