/**
 * Purpose: Settings → System → Audit log, newest first.
 * Responsibilities: Load pages of 100 entries and fetch older ones on request.
 * Public APIs: AuditPage
 * Dependencies: react, react-i18next, ../api/http, ../app/types
 * Notes: Action names and details are shown as recorded (they're identifiers, not translated).
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson } from "../api/http.js";
import type { AuditEntry } from "../app/types.js";

const PAGE = 100;

export function AuditPage(): JSX.Element {
  const { t, i18n } = useTranslation();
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
      <h1>{t("settings.pages.audit")}</h1>
      <p className="muted">{t("settings.audit.intro")}</p>
      {error === undefined ? null : <p className="error" role="alert">{error}</p>}
      <div className="table-wrap">
        <table className="stack-on-tablet">
          <thead><tr><th scope="col">{t("settings.audit.when")}</th><th scope="col">{t("settings.audit.who")}</th><th scope="col">{t("settings.audit.action")}</th><th scope="col">{t("settings.audit.target")}</th><th scope="col">{t("settings.audit.details")}</th><th scope="col">{t("settings.audit.ip")}</th></tr></thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{new Date(entry.occurredAt).toLocaleString(i18n.language)}</td>
                <td data-label={t("settings.audit.who")}>{entry.actorLabel}</td>
                <td data-label={t("settings.audit.action")}><code>{entry.action}</code></td>
                <td data-label={t("settings.audit.target")}>{entry.target ?? ""}</td>
                <td data-label={t("settings.audit.details")}>{entry.details === null ? "" : <code>{JSON.stringify(entry.details)}</code>}</td>
                <td data-label={t("settings.audit.ip")}>{entry.ipAddress ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more ? <button type="button" className="secondary" onClick={() => { void fetchPage(entries.at(-1)?.occurredAt); }}>{t("settings.audit.older")}</button> : null}
    </section>
  );
}
