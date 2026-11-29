/**
 * Purpose: Redeems a recovery link printed by `node dist/server/cli.js recover`.
 * Responsibilities: Read the token from the URL fragment, clear it from the address bar, post it once,
 *                   and hand the signed-in user back to the shell.
 * Public APIs: RecoverPage
 * Dependencies: ../api/http, ./MainApp (Me type)
 * Notes: The token is in the fragment so it never reaches server logs or Referer headers.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, postJson } from "../api/http.js";
import type { Me } from "./MainApp.js";

export function RecoverPage(props: { readonly onSignedIn: (me: Me) => void }): JSX.Element {
  const { t } = useTranslation();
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
      setError(t("recover.incomplete"));
      return;
    }
    postJson<Me>("/api/auth/recover", { token }).then(props.onSignedIn, (caught: unknown) => {
      setError(caught instanceof ApiError ? caught.message : t("recover.unknownError"));
    });
  }, [props.onSignedIn, t]);

  return (
    <main className="center">
      {error === undefined
        ? <p aria-busy="true">{t("recover.busy")}</p>
        : <div className="card"><h1>{t("recover.failed")}</h1><p className="error" role="alert">{error}</p><a href="/">{t("recover.back")}</a></div>}
    </main>
  );
}
