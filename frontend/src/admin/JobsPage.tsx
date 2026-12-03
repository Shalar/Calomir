/**
 * Purpose: Settings → System → Jobs: the built-in background jobs.
 * Responsibilities: For each job show what it does, how often it runs (changeable), whether it's on (a switch),
 *                   how its last run went and when it runs next; start a run now. While a job runs, the page checks
 *                   back every two seconds until it's done.
 * Public APIs: JobsPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ../ui/Switch
 * Notes: Needs settings.manage. A run started here goes on in the background on the server; leaving the page
 *        doesn't stop it. Job names and results are worded per job key under settings.jobs.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson, postJson, putJson } from "../api/http.js";
import { Switch } from "../ui/Switch.js";
import { useResource } from "./use-resource.js";

interface JobView {
  readonly key: string;
  readonly enabled: boolean;
  readonly intervalHours: number;
  readonly nextRunAt: string | null;
  readonly running: boolean;
  readonly lastStartedAt: string | null;
  readonly lastFinishedAt: string | null;
  readonly lastStatus: "ok" | "failed" | null;
  readonly lastError: string | null;
  readonly lastResult: Readonly<Record<string, number>> | null;
}

/** The schedules on offer, in hours (as the server accepts them). */
const INTERVALS = [1, 6, 24, 168] as const;
const INTERVAL_KEYS = { 1: "hourly", 6: "sixHours", 24: "daily", 168: "weekly" } as const;

/** Jobs the interface knows how to describe; unknown keys show their key. */
const KNOWN = { "icons.refresh": "iconsRefresh", "updates.check": "updatesCheck", "repositories.refresh": "repositoriesRefresh" } as const;
type KnownJob = (typeof KNOWN)[keyof typeof KNOWN];
const known = (key: string): KnownJob | undefined => (Object.hasOwn(KNOWN, key) ? KNOWN[key as keyof typeof KNOWN] : undefined);

export function JobsPage(): JSX.Element {
  const { t, i18n } = useTranslation();
  const jobs = useResource(useCallback(() => getJson<JobView[]>("/api/admin/jobs"), []));
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const running = jobs.data?.some((job) => job.running) ?? false;
  const { reload } = jobs;
  // Follow a run until it's done.
  useEffect(() => {
    if (!running) {
      return;
    }
    const timer = setInterval(() => { void reload(); }, 2000);
    return (): void => { clearInterval(timer); };
  }, [running, reload]);

  const when = (iso: string | null): string => (iso === null ? t("common.never") : new Date(iso).toLocaleString(i18n.language));
  const title = (job: JobView): string => { const name = known(job.key); return name === undefined ? job.key : t(`settings.jobs.${name}.title`); };
  const act = async (work: () => Promise<unknown>, done: string): Promise<void> => {
    setNotice(undefined);
    setFailure(undefined);
    try {
      await work();
      setNotice(done);
    } catch (caught: unknown) {
      setFailure(errorText(caught));
    }
    await reload();
  };
  const lastRun = (job: JobView): string => {
    if (job.running) {
      return t("settings.jobs.running");
    }
    if (job.lastStatus === null) {
      return t("settings.jobs.neverRan");
    }
    const name = known(job.key);
    const result = job.lastStatus === "failed" ? t("settings.jobs.failed", { error: job.lastError ?? "" })
      : name === undefined ? t("settings.jobs.ok")
      : name === "updatesCheck" ? t((job.lastResult?.["available"] ?? 0) > 0 ? "settings.jobs.updatesCheck.found" : "settings.jobs.updatesCheck.none")
      : t(`settings.jobs.${name}.result`, { refreshed: job.lastResult?.["refreshed"] ?? 0, failed: job.lastResult?.["failed"] ?? 0 });
    return `${when(job.lastFinishedAt)}: ${result}`;
  };

  return (
    <section className="page">
      <h1>{t("settings.pages.jobs")}</h1>
      <p className="muted">{t("settings.jobs.intro")}</p>
      {jobs.error === undefined ? null : <p className="error" role="alert">{jobs.error}</p>}
      {failure === undefined ? null : <p className="error" role="alert">{failure}</p>}
      {notice === undefined ? null : <p className="muted" role="status">{notice}</p>}
      {(jobs.data ?? []).map((job) => {
        const name = known(job.key);
        return (
          <article key={job.key} className="card wide" aria-label={title(job)}>
            <div className="row job-head">
              <h2>{title(job)}</h2>
              <Switch checked={job.enabled} label={t("settings.jobs.turnOn", { name: title(job) })}
                onChange={(enabled) => { void act(() => putJson(`/api/admin/jobs/${job.key}`, { enabled }), t(enabled ? "settings.jobs.turnedOn" : "settings.jobs.turnedOff", { name: title(job) })); }} />
            </div>
            {name === undefined ? null : <p className="muted">{t(`settings.jobs.${name}.description`)}</p>}
            <dl className="details">
              <dt><label htmlFor={`job-${job.key}-interval`}>{t("settings.jobs.schedule")}</label></dt>
              <dd>
                <select id={`job-${job.key}-interval`} value={job.intervalHours}
                  onChange={(event) => { void act(() => putJson(`/api/admin/jobs/${job.key}`, { intervalHours: Number(event.target.value) }), t("settings.jobs.scheduleSaved", { name: title(job) })); }}>
                  {INTERVALS.map((hours) => <option key={hours} value={hours}>{t(`settings.jobs.intervals.${INTERVAL_KEYS[hours]}`)}</option>)}
                </select>
              </dd>
              <dt>{t("settings.jobs.lastRun")}</dt>
              <dd role={job.running ? "status" : undefined}>{lastRun(job)}</dd>
              <dt>{t("settings.jobs.nextRun")}</dt>
              <dd>{job.enabled ? when(job.nextRunAt) : t("settings.jobs.off")}</dd>
            </dl>
            <div className="row">
              <button type="button" className="secondary" disabled={job.running}
                onClick={() => { void act(() => postJson(`/api/admin/jobs/${job.key}/run`, {}), t("settings.jobs.started", { name: title(job) })); }}>
                {job.running ? t("settings.jobs.running") : t("settings.jobs.runNow")}
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
