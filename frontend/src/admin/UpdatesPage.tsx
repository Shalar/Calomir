/**
 * Purpose: Settings → System → Updates: is a newer Calomir out, on which release channel.
 * Responsibilities: Show the running version, the newest release on the chosen channel (version, date, release
 *                   notes as plain text, a link, and the image to pull); choose the channel (stable, semi-stable,
 *                   cutting edge); check now; switch automatic checks on or off (the "updates.check" job).
 * Public APIs: UpdatesPage
 * Dependencies: react, react-i18next, ../api/http, ./use-resource, ./updates-api, ../ui/Switch
 * Notes: Needs settings.manage. Calomir never updates itself: pulling the new image is up to the admin. With
 *        automatic checks off, nothing is sent to GitHub except when Check now is pressed.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, getJson, postJson, putJson } from "../api/http.js";
import { Switch } from "../ui/Switch.js";
import { RELEASE_CHANNELS, type UpdatesView } from "./updates-api.js";
import { useResource } from "./use-resource.js";

interface JobState {
  readonly key: string;
  readonly enabled: boolean;
  readonly running: boolean;
  readonly lastStatus: "ok" | "failed" | null;
  readonly lastError: string | null;
  readonly intervalHours: number;
}

const INTERVAL_KEYS: Readonly<Record<number, "hourly" | "sixHours" | "daily" | "weekly">> = { 1: "hourly", 6: "sixHours", 24: "daily", 168: "weekly" };

export function UpdatesPage(): JSX.Element {
  const { t, i18n } = useTranslation();
  const data = useResource(useCallback(async () => {
    const [updates, jobs] = await Promise.all([getJson<UpdatesView>("/api/admin/updates"), getJson<JobState[]>("/api/admin/jobs")]);
    return { updates, job: jobs.find((job) => job.key === "updates.check") };
  }, []));
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const { reload } = data;
  const running = data.data?.job?.running ?? false;
  useEffect(() => {
    if (!running) {
      return;
    }
    const timer = setInterval(() => { void reload(); }, 1500);
    return (): void => { clearInterval(timer); };
  }, [running, reload]);

  const act = async (work: () => Promise<unknown>): Promise<void> => {
    setFailure(undefined);
    try {
      await work();
    } catch (caught: unknown) {
      setFailure(errorText(caught));
    }
    await reload();
  };
  const when = (iso: string | null): string => (iso === null ? t("common.never") : new Date(iso).toLocaleString(i18n.language));
  const updates = data.data?.updates;
  const job = data.data?.job;

  return (
    <section className="page">
      <h1>{t("settings.pages.updates")}</h1>
      <p className="muted">{t("settings.updates.intro")}</p>
      {data.error === undefined ? null : <p className="error" role="alert">{data.error}</p>}
      {failure === undefined ? null : <p className="error" role="alert">{failure}</p>}
      {updates === undefined ? <p aria-busy="true">{t("common.loading")}</p> : (
        <>
          <div className="card wide">
            <dl className="details">
              <dt>{t("settings.updates.current")}</dt><dd>{updates.current}</dd>
              <dt><label htmlFor="update-channel">{t("settings.updates.channel")}</label></dt>
              <dd>
                <select id="update-channel" value={updates.channel} onChange={(event) => {
                  void act(async () => {
                    await putJson("/api/admin/updates", { channel: event.target.value });
                    await postJson("/api/admin/updates/check", {});
                  });
                }}>
                  {RELEASE_CHANNELS.map((channel) => <option key={channel} value={channel}>{t(`settings.updates.channels.${channel}`)}</option>)}
                </select>
                <p className="muted">{t(`settings.updates.channelHelp.${updates.channel}`)}</p>
              </dd>
              <dt>{t("settings.updates.lastChecked")}</dt>
              <dd role={running ? "status" : undefined}>
                {running ? t("settings.updates.checking") : when(updates.checkedAt)}
                {!running && job?.lastStatus === "failed" ? <span className="error"> {t("settings.updates.checkFailed", { error: job.lastError ?? "" })}</span> : null}
              </dd>
            </dl>
            <div className="row job-head">
              <button type="button" className="secondary" disabled={running} onClick={() => { void act(() => postJson("/api/admin/updates/check", {})); }}>{t("settings.updates.checkNow")}</button>
              {job === undefined ? null : (
                <span className="row">
                  {/* As often as the job runs (Settings → System → Jobs changes it). */}
                  <span>{t("settings.updates.automaticHow", { interval: INTERVAL_KEYS[job.intervalHours] === undefined ? "" : t(`settings.jobs.intervals.${INTERVAL_KEYS[job.intervalHours] ?? "daily"}`) })}</span>
                  <Switch checked={job.enabled} label={t("settings.updates.automatic")} onChange={(enabled) => { void act(() => putJson("/api/admin/jobs/updates.check", { enabled })); }} />
                </span>
              )}
            </div>
          </div>
          {updates.checkedAt === null ? null : updates.available === null ? (
            <p className="muted" role="status">{t("settings.updates.upToDate")}</p>
          ) : (
            <article className="card wide" aria-label={t("settings.updates.availableLabel", { version: updates.available.version })}>
              <h2>{t("settings.updates.available", { version: updates.available.version })}</h2>
              <p className="muted">{updates.available.publishedAt === null ? null : t("settings.updates.published", { date: new Date(updates.available.publishedAt).toLocaleDateString(i18n.language) })}{" "}
                <a href={updates.available.url} target="_blank" rel="noopener noreferrer">{t("settings.updates.releasePage")}</a></p>
              <p>{t("settings.updates.pull")}</p>
              <pre className="release-image"><code>{`docker pull ${updates.available.image}`}</code></pre>
              {updates.available.notes === "" ? null : (
                <>
                  <h3>{t("settings.updates.notes")}</h3>
                  {/* Shown as text, never as HTML. */}
                  <pre className="release-notes">{updates.available.notes}</pre>
                </>
              )}
            </article>
          )}
        </>
      )}
    </section>
  );
}
