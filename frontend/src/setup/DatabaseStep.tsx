/**
 * Purpose: Setup screen for choosing and verifying the database.
 * Responsibilities: Preselect SQLite, show each verify() check, warn about unrelated tables, then save.
 * Public APIs: DatabaseStep
 * Dependencies: ./setup-api, ../api/http
 * Notes: The server re-verifies on save and saves nothing if any check fails.
 */
import { useState, type JSX } from "react";
import { ApiError } from "../api/http.js";
import type { DatabaseCheck, SetupApi, SetupStatus } from "./setup-api.js";

type Choice = "sqlite" | "postgres" | "mariadb";

const PLACEHOLDERS: Record<Choice, string> = {
  sqlite: "sqlite:/data/calomir.db",
  postgres: "postgres://user:password@host:5432/calomir",
  mariadb: "mariadb://user:password@host:3306/calomir",
};

export function DatabaseStep(props: { readonly api: SetupApi; readonly status: SetupStatus; readonly onDone: (step: SetupStatus["step"]) => void }): JSX.Element {
  const [choice, setChoice] = useState<Choice>("sqlite");
  const [url, setUrl] = useState(props.status.defaultDatabaseUrl);
  const [check, setCheck] = useState<DatabaseCheck | undefined>(undefined);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const choose = (next: Choice): void => {
    setChoice(next);
    setUrl(next === "sqlite" ? props.status.defaultDatabaseUrl : "");
    setCheck(undefined);
  };

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (caught: unknown) {
      setError(caught instanceof ApiError ? caught.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const verify = (): Promise<void> => run(async () => {
    setCheck(await props.api.checkDatabase(url));
    setAcknowledged(false);
  });

  const save = (): Promise<void> => run(async () => {
    const result = await props.api.applyDatabase(url, acknowledged);
    props.onDone(result.step);
  });

  const canSave = check !== undefined && check.report.ok && (check.foreignTables.length === 0 || acknowledged);

  return (
    <main className="center">
      <div className="card">
        <h1>Database</h1>
        {props.status.usesEnvironmentUrl ? (
          <p className="muted">DATABASE_URL is set, so the dashboard uses that database. Verify it to continue.</p>
        ) : (
          <>
            <div className="row" role="radiogroup" aria-label="Database type">
              {(["sqlite", "postgres", "mariadb"] as const).map((option) => (
                <button key={option} type="button" className={option === choice ? "" : "secondary"} aria-pressed={option === choice} onClick={() => { choose(option); }}>
                  {option === "sqlite" ? "SQLite" : option === "postgres" ? "PostgreSQL" : "MariaDB"}
                </button>
              ))}
            </div>
            <label htmlFor="url">Connection URL</label>
            <input id="url" type="text" spellCheck={false} placeholder={PLACEHOLDERS[choice]} value={url} onChange={(event) => { setUrl(event.target.value); setCheck(undefined); }} />
          </>
        )}
        <button type="button" disabled={busy || url.length === 0} onClick={() => { void verify(); }}>Verify</button>
        {check === undefined ? null : (
          <>
            <ul className="checks" aria-label="Verification results">
              {check.report.orderedChecks.map((item) => (
                <li key={item.name}><span className={`status-${item.status}`}>{item.status === "passed" ? "✓" : item.status === "failed" ? "✗" : "–"}</span> {item.message}</li>
              ))}
            </ul>
            {check.foreignTables.length === 0 ? null : (
              <div className="warning" role="alert">
                <p>This database already has {check.foreignTables.length} table(s) that don't belong to the dashboard: {check.foreignTables.join(", ")}.</p>
                <p>The dashboard won't modify them, but a database of its own is safer.</p>
                <label><input type="checkbox" checked={acknowledged} onChange={(event) => { setAcknowledged(event.target.checked); }} /> Use this database anyway</label>
              </div>
            )}
          </>
        )}
        {error === undefined ? null : <p className="error" role="alert">{error}</p>}
        <button type="button" disabled={busy || !canSave} onClick={() => { void save(); }}>Save and continue</button>
      </div>
    </main>
  );
}
