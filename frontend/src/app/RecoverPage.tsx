/**
 * Purpose: Redeems a recovery link printed by `node dist/server/cli.js recover`.
 * Responsibilities: Read the token from the URL fragment, clear it from the address bar, post it once,
 *                   and hand the signed-in user back to the shell.
 * Public APIs: RecoverPage
 * Dependencies: ../api/http, ./MainApp (Me type)
 * Notes: The token is in the fragment so it never reaches server logs or Referer headers.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { ApiError, postJson } from "../api/http.js";
import type { Me } from "./MainApp.js";

export function RecoverPage(props: { readonly onSignedIn: (me: Me) => void }): JSX.Element {
  const [error, setError] = useState<string | undefined>(undefined);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    const token = window.location.hash.replace(/^#/, "");
    window.history.replaceState(null, "", "/");
    if (token === "") {
      setError("This recovery link is incomplete.");
      return;
    }
    postJson<Me>("/api/auth/recover", { token }).then(props.onSignedIn, (caught: unknown) => {
      setError(caught instanceof ApiError ? caught.message : "Something went wrong.");
    });
  }, [props.onSignedIn]);

  return (
    <main className="center">
      {error === undefined
        ? <p aria-busy="true">Signing in with the recovery link…</p>
        : <div className="card"><h1>Recovery failed</h1><p className="error" role="alert">{error}</p><a href="/">Back to sign-in</a></div>}
    </main>
  );
}
