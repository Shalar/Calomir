/**
 * Purpose: The first-run setup screens.
 * Responsibilities: Collect the setup token, load the server's setup status, then run the setup wizard.
 * Public APIs: SetupApp
 * Dependencies: ./setup-api, ./TokenStep, ./SetupWizard
 * Notes: The token is kept in sessionStorage so a reload doesn't lose it; it's useless once setup ends.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { ApiError } from "../api/http.js";
import { SetupApi, type SetupStatus } from "./setup-api.js";
import { SetupWizard } from "./SetupWizard.js";
import { TokenStep } from "./TokenStep.js";

const TOKEN_KEY = "calomir.setupToken";

function readStoredToken(): string | undefined {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function SetupApp(props: { readonly onComplete: () => void }): JSX.Element {
  const [token, setToken] = useState<string | undefined>(readStoredToken);
  const [status, setStatus] = useState<SetupStatus | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);

  const { onComplete } = props;
  const finish = useCallback((): void => {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
    onComplete();
  }, [onComplete]);

  const refresh = useCallback(async (candidate: string): Promise<void> => {
    try {
      const next = await new SetupApi(candidate).status();
      if (next.step === "complete") {
        finish();
        return;
      }
      setStatus(next);
      setError(undefined);
      try { sessionStorage.setItem(TOKEN_KEY, candidate); } catch { /* storage unavailable */ }
    } catch (caught: unknown) {
      setToken(undefined);
      setError(caught instanceof ApiError && caught.status === 401 ? "That setup token isn't valid." : "Couldn't reach the server.");
    }
  }, [finish]);

  useEffect(() => {
    if (token !== undefined) {
      void refresh(token);
    }
  }, [token, refresh]);

  if (token === undefined || status === undefined) {
    return <TokenStep error={error} onSubmit={setToken} />;
  }
  return <SetupWizard api={new SetupApi(token)} status={status} onStatusChanged={() => refresh(token)} onComplete={finish} />;
}
