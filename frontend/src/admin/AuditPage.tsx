/**
 * Purpose: Admin page showing the audit log, newest first.
 * Responsibilities: Load pages of 100 entries and fetch older ones on request.
 * Public APIs: AuditPage
 * Dependencies: ../api/http, ../app/types
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { errorText, getJson } from "../api/http.js";
import type { AuditEntry } from "../app/types.js";

const PAGE = 100;

export function AuditPage(): JSX.Element {
  const [entries, setEntries] = useState<readonly AuditEntry[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const fetchPage = useCallback(async (before: string | undefined): Promise<void> => {
    try {
      const query = new URLSearchParams({ limit: String(PAGE), ...(before === undefined ? {} : { before }) });
      const page = await getJson<AuditEntry[]>(`/api/admin/audit?${query.toString()}`);
      setEntries((current) => (before === undefined ? page : [...current, ...page]));
      setMore(page.length === PAGE);
    } catch (caught: unknown) {
      setError(errorText(caught));
    }
  }, []);
  useEffect(() => { void fetchPage(undefined); }, [fetchPage]);

  return (
    <section className="page">
      <h1>Audit log</h1>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Details</th><th>IP</th></tr></thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{new Date(entry.occurredAt).toLocaleString()}</td>
                <td>{entry.actorLabel}</td>
                <td><code>{entry.action}</code></td>
                <td>{entry.target ?? ""}</td>
                <td>{entry.details === null ? "" : <code>{JSON.stringify(entry.details)}</code>}</td>
                <td>{entry.ipAddress ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more ? <button type="button" className="secondary" onClick={() => { void fetchPage(entries.at(-1)?.occurredAt); }}>Load older</button> : null}
    </section>
  );
}
