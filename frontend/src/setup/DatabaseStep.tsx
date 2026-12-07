/**
 * Purpose: Setup wizard step for choosing and verifying the database.
 * Responsibilities: SQLite file path, or host, port, database name, username, password and options for
 *                   PostgreSQL and MariaDB, building the connection URL as you type (password hidden in the
 *                   preview); paste a URL to fill the fields; verify and show each check; warn about tables
 *                   that belong to something else; offer to reuse a database that already has the dashboard.
 * Public APIs: DatabaseStep, databaseStepReady
 * Dependencies: ./database-url, ./wizard-state, ./setup-api, ../ui/PasswordInput
 * Notes: Verifying saves nothing; the database is saved at the Review step. The server verifies again then.
 */
import { useState, type JSX } from "react";
import { ApiError } from "../api/http.js";
import { PasswordInput } from "../ui/PasswordInput.js";
import { fieldsForKind, maskDatabaseUrl, parseDatabaseUrl, type DatabaseFields, type DatabaseKind } from "./database-url.js";
import type { SetupApi, SetupStatus } from "./setup-api.js";
import { currentDatabaseUrl, type WizardState } from "./wizard-state.js";

const KINDS: readonly { readonly kind: DatabaseKind; readonly label: string; readonly hint: string }[] = [
  { kind: "sqlite", label: "SQLite", hint: "A file in the data directory. Nothing else to run; fine for a home or small team." },
  { kind: "postgres", label: "PostgreSQL", hint: "Version 15 or later, on a server you run." },
  { kind: "mariadb", label: "MariaDB", hint: "Version 10.11 or later, on a server you run." },
];

/** Whether Next may continue: verified for the current URL, nothing failing, other apps' tables acknowledged. */
export function databaseStepReady(state: WizardState, status: SetupStatus): boolean {
  if (status.step === "admin") {
    return true;
  }
  const check = state.verified;
  return check?.url === currentDatabaseUrl(state, status) && check.check.report.ok && !check.check.existingInstallation && !check.check.olderInstallation && !check.check.otherKey
    && (check.check.foreignTables.length === 0 || state.acknowledgedForeignTables);
}

interface Props {
  readonly api: SetupApi;
  readonly status: SetupStatus;
  readonly state: WizardState;
  readonly onChange: (next: WizardState) => void;
  /** The database already has a set-up dashboard: use it as is (setup ends). */
  readonly onUseExisting: (url: string) => Promise<void>;
}

export function DatabaseStep(props: Props): JSX.Element {
  const { state, status, onChange } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [pasted, setPasted] = useState("");
  const url = currentDatabaseUrl(state, status);
  const fields = state.database;
  const verified = state.verified?.url === url ? state.verified.check : undefined;

  if (status.step === "admin") {
    return (
      <>
        <h2>Database</h2>
        <p className="info">A database was already chosen and prepared earlier (setup stopped before the administrator was created). Continue with the next steps.</p>
      </>
    );
  }

  const set = (changes: Partial<DatabaseFields>): void => {
    onChange({ ...state, database: { ...fields, ...changes }, acknowledgedForeignTables: false });
  };

  const verify = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      const check = await props.api.checkDatabase(url);
      onChange({ ...state, verified: { url, check }, acknowledgedForeignTables: false });
    } catch (caught: unknown) {
      setError(caught instanceof ApiError ? caught.message : "Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  };

  const text = (id: keyof DatabaseFields, label: string, options: { readonly placeholder?: string; readonly autoComplete?: string; readonly inputMode?: "numeric" } = {}): JSX.Element => (
    <div className="field">
      <label htmlFor={`db-${id}`}>{label}</label>
      <input id={`db-${id}`} type="text" spellCheck={false} autoComplete={options.autoComplete ?? "off"} inputMode={options.inputMode} placeholder={options.placeholder}
        value={fields[id]} onChange={(event) => { set({ [id]: event.target.value }); }} />
    </div>
  );

  return (
    <>
      <h2>Database</h2>
      {status.usesEnvironmentUrl ? (
        <p className="info">DATABASE_URL is set, so the dashboard uses that database. Verify it to continue.</p>
      ) : (
        <>
          <fieldset className="choice">
            <legend>Database type</legend>
            {KINDS.map((option) => (
              <label key={option.kind} className="choice-option">
                <input type="radio" name="db-kind" checked={fields.kind === option.kind} onChange={() => { onChange({ ...state, database: fieldsForKind(fields, option.kind), acknowledgedForeignTables: false }); }} />
                <span><strong>{option.label}</strong><br /><span className="muted">{option.hint}</span></span>
              </label>
            ))}
          </fieldset>
          {fields.kind === "sqlite" ? text("file", "Database file", { placeholder: "/data/calomir.db" }) : (
            <>
              <div className="field-grid">
                {text("host", "Host", { placeholder: "localhost" })}
                {text("port", "Port", { inputMode: "numeric" })}
              </div>
              {text("database", "Database name", { placeholder: "calomir" })}
              <div className="field-grid">
                {text("username", "Username", { autoComplete: "off" })}
                <div className="field">
                  <label htmlFor="db-password">Password</label>
                  <PasswordInput id="db-password" autoComplete="off" value={fields.password} onChange={(password) => { set({ password }); }} />
                </div>
              </div>
              {text("options", "Options (optional)", { placeholder: "sslmode=require" })}
            </>
          )}
          <p className="muted">Connection URL: <code className="url-preview">{url === "" ? "fill in the fields above" : maskDatabaseUrl(url)}</code></p>
          <details>
            <summary>Have a connection URL? Paste it</summary>
            <div className="row">
              <input aria-label="Connection URL to paste" type="text" spellCheck={false} placeholder="postgres://user:password@host:5432/calomir" value={pasted} onChange={(event) => { setPasted(event.target.value); }} />
              <button type="button" className="secondary" disabled={pasted.trim() === ""} onClick={() => {
                const parsed = parseDatabaseUrl(pasted, fields);
                if (parsed === undefined) {
                  setError("That doesn't look like a sqlite:, postgres:// or mariadb:// URL.");
                  return;
                }
                setError(undefined);
                setPasted("");
                onChange({ ...state, database: parsed, acknowledgedForeignTables: false });
              }}>Fill in the fields</button>
            </div>
          </details>
        </>
      )}
      <div className="row">
        <button type="button" className={verified === undefined ? "" : "secondary"} disabled={busy || url === ""} onClick={() => { void verify(); }}>{busy ? "Testing…" : "Test connection"}</button>
        {verified === undefined && state.verified !== undefined ? <span className="muted">Changed since the last test: test again.</span> : null}
      </div>
      {verified === undefined ? null : (
        <>
          <ul className="checks" aria-label="Verification results">
            {verified.report.orderedChecks.map((item) => (
              <li key={item.name}><span className={`status-${item.status}`}>{item.status === "passed" ? "✓" : item.status === "failed" ? "✗" : "–"}</span> {item.message}</li>
            ))}
          </ul>
          {verified.otherKey ? (
            <div className="warning" role="alert">
              <p>This database holds a Calomir installation that was set up with a different master.key, and its secrets need that key. Put that installation's master.key in this data directory and start Calomir again, or choose a new, empty database.</p>
            </div>
          ) : verified.olderInstallation ? (
            <div className="warning" role="alert">
              <p>This database holds a Calomir installation from before 1.1.0-alpha.9, which this version can't continue. Choose a new, empty database (for SQLite, a new data directory) and set Calomir up again.</p>
            </div>
          ) : verified.existingInstallation ? (
            <div className="info" role="status">
              <p>This database already holds a Calomir installation. You can use it as it is: its accounts, groups and settings are kept, and the rest of this wizard is skipped. If it was never finished, setup continues where it stopped.</p>
              <button type="button" disabled={busy} onClick={() => { setBusy(true); void props.onUseExisting(url).catch((caught: unknown) => { setError(caught instanceof ApiError ? caught.message : "Something went wrong."); }).finally(() => { setBusy(false); }); }}>Use this installation</button>
            </div>
          ) : verified.foreignTables.length === 0 ? null : (
            <div className="warning" role="alert">
              <p>This database already has {verified.foreignTables.length} table(s) that don't belong to the dashboard: {verified.foreignTables.join(", ")}.</p>
              <p>The dashboard won't modify them, but a database of its own is safer.</p>
              <label className="inline"><input type="checkbox" checked={state.acknowledgedForeignTables} onChange={(event) => { onChange({ ...state, acknowledgedForeignTables: event.target.checked }); }} /> Use this database anyway</label>
            </div>
          )}
        </>
      )}
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
    </>
  );
}
