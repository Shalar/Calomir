/**
 * Purpose: Settings → System → Audit log, newest first.
 * Responsibilities: Load pages of 100 entries and fetch older ones on request.
 * Public APIs: AuditPage
 * Dependencies: react, react-i18next, ../api/http, ../app/types, ../i18n/locales/en.json (which actions have labels)
 * Notes: Actions show in plain words (an action without a label shows as recorded), targets by their current name
 *        when the server knows one, and details as "key: value" lines.
 */
import type { TFunction } from "i18next";
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson } from "../api/http.js";
import type { AuditEntry } from "../app/types.js";
import en from "../i18n/locales/en.json" with { type: "json" };

const PAGE = 100;

type ActionKey = keyof typeof en.settings.audit.actions;

/** An action in plain words ("auth.login" → "Signed in"), or as recorded when it has no label. */
function actionLabel(action: string, t: TFunction): string {
  const key = action.replaceAll(".", "_");
  return Object.hasOwn(en.settings.audit.actions, key) ? t(`settings.audit.actions.${key as ActionKey}`) : action;
}

/** "allowedOrigins" → "allowed origins". */
const words = (key: string): string => key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

function valueText(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map(valueText).join(", ");
  }
  if (value === null || value === undefined) {
    return "–";
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

/** Details as one "key: value" line each, instead of raw JSON. */
function DetailsList(props: { readonly details: Readonly<Record<string, unknown>> }): JSX.Element {
  return (
    <span className="audit-details">
      {Object.entries(props.details).map(([key, value]) => <span key={key} className="detail-line"><span className="muted">{words(key)}:</span> {valueText(value)}</span>)}
    </span>
  );
}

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
                <td data-label={t("settings.audit.action")}>{actionLabel(entry.action, t)}</td>
                <td data-label={t("settings.audit.target")}>{entry.targetLabel ?? entry.target ?? ""}</td>
                <td data-label={t("settings.audit.details")}>{entry.details === null ? "" : <DetailsList details={entry.details} />}</td>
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
