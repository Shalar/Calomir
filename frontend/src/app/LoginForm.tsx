/**
 * Purpose: Local sign-in form.
 * Responsibilities: Post credentials and report the generic error the server returns.
 * Public APIs: LoginForm
 * Dependencies: ../api/http, ./MainApp (Me type)
 */
import { useState, type JSX } from "react";
import { ApiError, postJson } from "../api/http.js";
import type { Me } from "./MainApp.js";

export function LoginForm(props: { readonly onSignedIn: (me: Me) => void }): JSX.Element {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      props.onSignedIn(await postJson<Me>("/api/auth/login", { username, password }));
    } catch (caught: unknown) {
      setError(caught instanceof ApiError ? caught.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="center">
      <form className="card" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <h1>Sign in</h1>
        <label htmlFor="username">Username</label>
        <input id="username" type="text" autoComplete="username" value={username} onChange={(event) => { setUsername(event.target.value); }} />
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); }} />
        {error === undefined ? null : <p className="error" role="alert">{error}</p>}
        <button type="submit" disabled={busy || username === "" || password === ""}>Sign in</button>
      </form>
    </main>
  );
}
