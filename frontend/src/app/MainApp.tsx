/**
 * Purpose: The dashboard in normal mode.
 * Responsibilities: Load /api/me, redeem /recover links, hold users who must change their password or set
 *                   up two-factor sign-in, and otherwise render the shell inside the router; all inside the
 *                   appearance provider, reloaded whenever the visitor signs in or out. Follows the user's language.
 * Public APIs: MainApp, Me (re-exported)
 * Dependencies: react, react-router, ../api/http, ./RecoverPage, ../shell/AppShell
 * Notes: What a user may do is decided by the server; the shell only reflects it.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { BrowserRouter } from "react-router";
import { getJson } from "../api/http.js";
import { AppShell } from "../shell/AppShell.js";
import { useLanguageFollower } from "../i18n/i18n.js";
import { AppearanceProvider } from "./appearance.js";
import { RecoverPage } from "./RecoverPage.js";
import { RequiredActionsPage } from "./RequiredActionsPage.js";
import type { Me } from "./types.js";

export type { Me } from "./types.js";

export function MainApp(): JSX.Element {
  const [me, setMe] = useState<Me | undefined>(undefined);
  const [recovering, setRecovering] = useState(window.location.pathname === "/recover");

  const load = useCallback((): void => {
    getJson<Me>("/api/me").then(setMe, () => { setMe(undefined); });
  }, []);

  useEffect(() => {
    if (!recovering) {
      load();
    }
  }, [load, recovering]);
  const recovered = useCallback((signedIn: Me): void => {
    window.history.replaceState(null, "", "/");
    setMe(signedIn);
    setRecovering(false);
  }, []);

  useLanguageFollower(me?.language, me?.defaultLanguage);
  const identity = me === undefined ? "" : me.principal.kind === "guest" ? "guest" : me.principal.id;
  return <AppearanceProvider identity={identity}>{content()}</AppearanceProvider>;

  function content(): JSX.Element {
    if (recovering) {
      return <RecoverPage onSignedIn={recovered} />;
    }
    if (me === undefined) {
      return <main className="center" aria-busy="true" />;
    }
    if (me.requiredActions.actions.length > 0) {
      return <RequiredActionsPage me={me} reloadMe={load} />;
    }
    return (
      <BrowserRouter>
        <AppShell me={me} onMeChanged={setMe} reloadMe={load} />
      </BrowserRouter>
    );
  }
}
