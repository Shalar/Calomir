/**
 * Purpose: The first step of adding a widget: which one.
 * Responsibilities: List the catalog (add-widget-steps: ready, needs approval, install, update, incompatible) as
 *                   searchable cards. A ready one is chosen with a click. Any other opens in the step: Install (or
 *                   Update) from its repository when it isn't installed, which doesn't approve it; then the full review
 *                   (WidgetReview) and an explicit Approve and continue. Back to the list leaves what was installed
 *                   installed and unapproved.
 * Public APIs: WidgetCatalogStep
 * Dependencies: react, react-i18next, ../../api/http, ./add-widget-steps, ./WidgetReview
 * Notes: Only someone who may install and approve (widgets.manage) is shown anything but ready widgets, and the
 *        buttons to install and approve; the server checks both again.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, postJson, putJson } from "../../api/http.js";
import type { CatalogEntry } from "./add-widget-steps.js";
import { WidgetReview } from "./WidgetReview.js";

interface Props {
  readonly entries: readonly CatalogEntry[];
  /** Repositories' offers couldn't be listed (shown, but the installed widgets still are). */
  readonly offersError: string | undefined;
  readonly canInstall: boolean;
  /** Reloads the installed packages after one is installed or approved. */
  readonly onPackagesChanged: () => Promise<void>;
  /** A ready widget was chosen (or just approved): set it up. */
  readonly onChosen: (id: string) => void;
}

export function WidgetCatalogStep(props: Props): JSX.Element {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const entry = props.entries.find((candidate) => candidate.id === opened);
  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
      await props.onPackagesChanged();
      return true;
    } catch (caught: unknown) {
      setError(errorText(caught));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (entry !== undefined && entry.state !== "ready" && props.canInstall) {
    const offer = entry.offer;
    // Not installed, or a newer version offered: installing comes first, and approves nothing.
    const installFirst = (entry.state === "install" || entry.state === "update") && offer !== undefined;
    return (
      <div className="catalog-detail">
        <h3>{t("settings.addWidget.versionTitle", { name: entry.title, version: entry.version })}</h3>
        {error === undefined ? null : <p className="error" role="alert">{error}</p>}
        {installFirst ? (
          <>
            <p>{entry.description}</p>
            <p className="muted">{t(entry.state === "update" ? "settings.addWidget.updateIntro" : "settings.addWidget.installIntro", { name: entry.title, version: entry.version, repository: offer.repository.name })}</p>
            <div className="row">
              <button type="button" disabled={busy} onClick={() => { void run(() => postJson("/api/admin/repositories/widgets/install", { repository: offer.repository.id, id: offer.id })); }}>
                {busy ? t("settings.addWidget.installing") : t(entry.state === "update" ? "settings.addWidget.update" : "settings.addWidget.install")}
              </button>
            </div>
          </>
        ) : entry.pkg === undefined ? null : (
          <>
            <p className="muted">{t("settings.addWidget.reviewIntro", { name: entry.title, version: entry.version })}</p>
            <WidgetReview pkg={entry.pkg} />
            <div className="row">
              <button type="button" disabled={busy} onClick={() => {
                const id = entry.id;
                void run(() => putJson(`/api/admin/widget-packages/${id}`, { enabled: true })).then((done) => { if (done) { props.onChosen(id); } });
              }}>{t("settings.addWidget.approveContinue")}</button>
            </div>
          </>
        )}
        <div className="row">
          <button type="button" className="secondary" disabled={busy} onClick={() => { setOpened(undefined); setError(undefined); }}>{t("settings.addWidget.chooseAnother")}</button>
        </div>
      </div>
    );
  }

  const words = query.trim().toLowerCase();
  const shown = props.entries.filter((candidate) => words === "" || `${candidate.title} ${candidate.description}`.toLowerCase().includes(words));
  return (
    <>
      <p className="muted">{props.canInstall ? t("settings.addWidget.chooseHelp") : t("settings.addWidget.chooseHelpReady")}</p>
      <label className="sr-only" htmlFor="add-widget-search">{t("settings.addWidget.search")}</label>
      <input id="add-widget-search" type="search" placeholder={t("settings.addWidget.search")} value={query} onChange={(event) => { setQuery(event.target.value); }} />
      {props.offersError === undefined ? null : <p className="muted" role="note">{t("settings.addWidget.offersFailed", { error: props.offersError })}</p>}
      {props.entries.length === 0 ? <p className="muted">{props.canInstall ? t("settings.addWidget.noneAtAll") : t("settings.addWidget.noneReady")}</p>
        : shown.length === 0 ? <p className="muted">{t("settings.addWidget.noMatch")}</p> : (
          <ul className="widget-catalog" aria-label={t("settings.addWidget.catalog")}>
            {shown.map((candidate) => (
              <li key={candidate.id}>
                <button type="button" className="catalog-card" disabled={candidate.state === "incompatible"} aria-label={t("settings.addWidget.chooseOne", { name: candidate.title, state: t(`settings.addWidget.states.${candidate.state}`, { version: candidate.requires ?? "" }) })}
                  onClick={() => { if (candidate.state === "ready") { props.onChosen(candidate.id); } else { setOpened(candidate.id); setError(undefined); } }}>
                  <span className="catalog-title"><strong>{candidate.title}</strong> <span className="muted">{candidate.version}</span></span>
                  <span className={`badge${candidate.state === "ready" ? "" : " warn"}`}>{t(`settings.addWidget.states.${candidate.state}`, { version: candidate.requires ?? "" })}</span>
                  <span className="catalog-description muted">{candidate.description}</span>
                  {candidate.offer === undefined || candidate.state === "approval" ? null : <span className="catalog-source muted">{t("settings.addWidget.from", { repository: candidate.offer.repository.name })}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
    </>
  );
}
