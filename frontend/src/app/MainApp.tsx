/**
 * Purpose: The dashboard shell in normal mode (stage 1: sign-in and a placeholder home).
 * Responsibilities: Load /api/me, show the sign-in form to guests, and a top bar with sign-out to users.
 * Public APIs: MainApp
 * Dependencies: ../api/http, ./LoginForm
 * Notes: What a user may do is decided by the server; this view only reflects /api/me.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { getJson, postJson } from "../api/http.js";
import { LoginForm } from "./LoginForm.js";

export interface Me {
  readonly principal: { readonly kind: "guest" } | { readonly kind: "user"; readonly id: string; readonly username: string; readonly displayName: string };
  readonly permissions: readonly string[];
}

export function MainApp(): JSX.Element {
  const [me, setMe] = useState<Me | undefined>(undefined);

  const load = useCallback(async (): Promise<void> => {
    setMe(await getJson<Me>("/api/me"));
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (me === undefined) {
    return <main className="center" aria-busy="true" />;
  }
  if (me.principal.kind === "guest") {
    return <LoginForm onSignedIn={setMe} />;
  }
  return (
    <>
      <header className="topbar">
        <strong>Calomir</strong>
        <div className="row">
          <span className="muted">{me.principal.displayName}</span>
          <button type="button" className="secondary" onClick={() => { void postJson("/api/auth/logout", {}).then(load); }}>Sign out</button>
        </div>
      </header>
      <main className="center"><p className="muted">Your menu will appear here.</p></main>
    </>
  );
}
