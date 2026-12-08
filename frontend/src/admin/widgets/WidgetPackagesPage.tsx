/**
 * Purpose: Settings → Widgets → Installation: widget packages.
 * Responsibilities: List packages with their state; upload a package (zip); review exactly what a package asks for
 *                   (services, how each one's secret is sent, every call with its method, path, read/write and kept fields) in a
 *                   dialog, and enable (approve), disable or remove it there (removing asks first).
 * Public APIs: WidgetPackagesPage
 * Dependencies: react, react-i18next, ../../api/http, ../use-resource, ./widget-admin-types, ../../ui (Dialog,
 *               ConfirmDialog, Field), ../repositories/RepositoryPackages
 * Notes: Enabling approves the shown version; an updated package needs approving again before its widgets run.
 *        Needs widgets.manage. Packages from repositories are listed below the installed ones (RepositoryPackages).
 */
import { useCallback, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, errorText, getJson, postJson, putJson } from "../../api/http.js";
import { ConfirmDialog } from "../../ui/ConfirmDialog.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { RepositoryPackages } from "../repositories/RepositoryPackages.js";
import { useResource } from "../use-resource.js";
import type { LoginSession, ManifestAction, PackageView } from "./widget-admin-types.js";

const MAX_BYTES = 2 * 1024 * 1024;

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** The fixed values an action always sends in its body (what a JSON-RPC read asks for), for the review. */
function fixedBody(action: ManifestAction): string {
  return Object.entries(action.body ?? {}).filter(([, spec]) => spec.type === "fixed" || spec.type === "json")
    .map(([name, spec]) => `${name}=${typeof spec.value === "string" ? spec.value : JSON.stringify(spec.value)}`).join(" ").slice(0, 300);
}

/** How a login service signs in, for the review. */
function LoginLine(props: { readonly service: string; readonly session: LoginSession | undefined; readonly digest?: boolean | undefined }): JSX.Element {
  const { t } = useTranslation();
  const session = props.session;
  if (props.digest === true) {
    return <>{t("settings.packages.serviceDigestLine", { service: props.service })}</>;
  }
  if (session === undefined) {
    return <>{t("settings.packages.serviceLoginLine", { service: props.service })}</>;
  }
  const keep = [session.keep, ...(session.alsoKeep ?? [])].map((one) => (one.from === "cookie" ? one.names.join(", ") : one.from === "header" ? one.name : one.sendAs)).join(", ");
  return session.signIn === undefined
    ? <>{t("settings.packages.serviceHandshakeLine", { service: props.service, status: session.handshakeStatus ?? 0 })} <code>{keep}</code></>
    : <>{t("settings.packages.serviceSessionLine", { service: props.service })} <code>POST {session.signIn.path}</code> {t("settings.packages.serviceSessionKeeps")} <code>{keep}</code></>;
}

export function WidgetPackagesPage(): JSX.Element {
  const { t } = useTranslation();
  const packages = useResource(useCallback(() => getJson<PackageView[]>("/api/admin/widget-packages"), []));
  const [reviewing, setReviewing] = useState<string | undefined>(undefined);
  const [removing, setRemoving] = useState<PackageView | undefined>(undefined);
  const [message, setMessage] = useState<{ readonly ok: boolean; readonly text: string } | undefined>(undefined);
  const [dialogError, setDialogError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const list = packages.data ?? [];
  const reviewed = list.find((pkg) => pkg.manifest.id === reviewing);
  const status = (pkg: PackageView): string => (!pkg.enabled ? t("settings.packages.disabled")
    : pkg.needsApproval ? t("settings.packages.needsApproval", { version: pkg.manifest.version }) : t("settings.packages.enabled"));

  /** Runs a change from the review dialog: closes it and reports on the page when it worked, else shows the error in it. */
  const change = async (work: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    const failed = await packages.attempt(work);
    setBusy(false);
    setDialogError(failed);
    if (failed === undefined) {
      setReviewing(undefined);
      setRemoving(undefined);
      setMessage({ ok: true, text: done });
    }
    return failed === undefined;
  };
  const upload = (file: File | undefined): void => {
    if (file === undefined) {
      return;
    }
    if (file.size > MAX_BYTES) {
      setMessage({ ok: false, text: t("settings.packages.tooBig") });
      return;
    }
    setBusy(true);
    setMessage(undefined);
    void (async (): Promise<void> => {
      try {
        await postJson("/api/admin/widget-packages", { data: await base64Of(file) });
        setMessage({ ok: true, text: t("settings.packages.uploaded", { name: file.name }) });
      } catch (caught: unknown) {
        setMessage({ ok: false, text: errorText(caught) });
      } finally {
        setBusy(false);
        await packages.reload();
      }
    })();
  };
  const closeReview = (): void => { setReviewing(undefined); setDialogError(undefined); };

  return (
    <section className="page">
      <h1>{t("settings.pages.packages")}</h1>
      <p className="muted">{t("settings.packages.intro")}</p>
      {packages.error === undefined ? null : <p className="error" role="alert">{packages.error}</p>}
      <div className="card wide" aria-label={t("settings.packages.title")}>
        <h2>{t("settings.packages.title")}</h2>
        <div className="table-wrap">
          <table className="stack-on-phone">
            <thead><tr><th scope="col">{t("settings.packages.widget")}</th><th scope="col">{t("settings.packages.version")}</th><th scope="col">{t("settings.packages.status")}</th><th scope="col">{t("settings.packages.used")}</th><th scope="col"><span className="sr-only">{t("common.actions")}</span></th></tr></thead>
            <tbody>
              {list.map((pkg) => (
                <tr key={pkg.manifest.id}>
                  <td>{pkg.manifest.title} <code>{pkg.manifest.id}</code></td>
                  <td data-label={t("settings.packages.version")}>{pkg.manifest.version}</td>
                  <td data-label={t("settings.packages.status")}>{status(pkg)}</td>
                  <td data-label={t("settings.packages.used")}>{pkg.widgets}</td>
                  <td><button type="button" className="secondary" aria-label={t("settings.packages.reviewPackage", { name: pkg.manifest.title })} onClick={() => { setReviewing(pkg.manifest.id); setMessage(undefined); }}>{t("settings.packages.review")}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Field id="package-file" label={t("settings.packages.upload")}>
          {(control) => <input {...control} type="file" accept=".zip,application/zip" disabled={busy} onChange={(event) => { upload(event.target.files?.[0]); event.target.value = ""; }} />}
        </Field>
        {message === undefined ? null : <p className={message.ok ? "muted" : "error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
      </div>
      {reviewed === undefined || removing !== undefined ? null : (
        <Dialog title={`${reviewed.manifest.title} ${reviewed.manifest.version}`} error={dialogError} onCancel={closeReview} className="package-dialog"
          actions={(
            <>
              {!reviewed.enabled || reviewed.needsApproval
                ? <button type="button" disabled={busy} onClick={() => { void change(() => putJson(`/api/admin/widget-packages/${reviewed.manifest.id}`, { enabled: true }), t("settings.packages.enabledDone", { name: reviewed.manifest.title, version: reviewed.manifest.version })); }}>{t("settings.packages.approve")}</button>
                : <button type="button" className="secondary" disabled={busy} onClick={() => { void change(() => putJson(`/api/admin/widget-packages/${reviewed.manifest.id}`, { enabled: false }), t("settings.packages.disabledDone", { name: reviewed.manifest.title })); }}>{t("settings.packages.disable")}</button>}
              <button type="button" className="secondary" disabled={busy || reviewed.widgets > 0} title={reviewed.widgets > 0 ? t("settings.packages.inUse") : undefined} onClick={() => { setRemoving(reviewed); setDialogError(undefined); }}>{t("common.remove")}</button>
              <button type="button" className="secondary" onClick={closeReview}>{t("settings.packages.close")}</button>
            </>
          )}>
          <p>{reviewed.manifest.description}</p>
          {reviewed.sha256 === null ? null : <p className="muted">SHA-256 <code>{reviewed.sha256}</code></p>}
          {reviewed.manifest.requires?.["calomir"] === undefined ? null : <p className="muted">{t("settings.packages.requiresCalomir", { version: reviewed.manifest.requires["calomir"] })}</p>}
          <h3>{t("settings.packages.services")}</h3>
          <ul>{Object.entries(reviewed.manifest.services).map(([kind, service]) => (
            <li key={kind}>
              {service.secret.type === "template" ? t("settings.packages.serviceTemplateLine", { service: service.label, count: service.secret.fields.length })
                : service.secret.type === "login" ? <LoginLine service={service.label} session={service.secret.session} digest={service.secret.digest} />
                  : service.secret.session !== undefined ? <LoginLine service={service.label} session={service.secret.session} />
                  : service.secret.query !== undefined
                    ? <>{t("settings.packages.serviceQueryLine", { service: service.label })} <code>?{service.secret.query}={service.secret.format ?? "{secret}"}</code></>
                    : <>{t("settings.packages.serviceLine", { service: service.label })} <code>{service.secret.header}: {service.secret.format ?? "{secret}"}</code></>}
              {service.userSignIn === true ? <> {t("settings.packages.userSignIn")}</> : null}
              {service.oauth === undefined ? null : (
                <> {t("settings.packages.oauthLine", { host: new URL(service.oauth.authorizeUrl ?? service.oauth.deviceUrl ?? service.oauth.tokenUrl).host })} <code>{service.oauth.scopes.length === 0 ? "-" : service.oauth.scopes.join(" ")}</code></>
              )}
            </li>
          ))}</ul>
          {reviewed.manifest.storage === undefined ? null : <p className="muted">{t("settings.packages.storage", { purpose: reviewed.manifest.storage.purpose, size: Math.round(reviewed.manifest.storage.perUser / 1024) })}</p>}
          {reviewed.manifest.sharedStorage === undefined ? null : <p className="muted">{t("settings.packages.sharedStorage", { purpose: reviewed.manifest.sharedStorage.purpose, size: Math.round(reviewed.manifest.sharedStorage.size / 1024) })}</p>}
          <p className="muted">{(reviewed.manifest.links ?? []).length === 0 ? t("settings.packages.linksServicesOnly") : <>{t("settings.packages.linksAlso")} {(reviewed.manifest.links ?? []).map((link) => <code key={link} className="origin">{link}</code>)}</>}</p>
          <h3>{t("settings.packages.calls")}</h3>
          <ul className="action-list">
            {reviewed.manifest.actions.map((action) => (
              <li key={action.name}>
                <code>{action.method} {action.path}</code> {t("settings.packages.on", { service: reviewed.manifest.services[action.service]?.label ?? action.service })}
                {action.access === "write" ? <span className="badge warn">{t("settings.packages.writes")}</span> : <span className="badge">{t("settings.packages.reads")}</span>}
                {action.filters === undefined || action.filters.length === 0 ? null : <span className="badge">{t("settings.packages.filtered", { filters: action.filters.map((filter) => filter.label).join(", ") })}</span>}
                {action.people === undefined ? null : <span className="badge">{t("settings.packages.people", { fields: action.people.flatMap((spec) => [spec.id, ...spec.names, ...spec.images, ...spec.hidden]).join(", ") })}</span>}
                {action.format === "image" ? <span className="badge">{t("settings.packages.image")}</span> : null}
                {action.format === "status" ? <span className="badge">{t("settings.packages.statusCheck")}</span> : null}
                {action.format === "feed" ? <span className="badge">{t("settings.packages.feed")}</span> : null}
                {action.format === "xml" ? <span className="badge">{t("settings.packages.xml")}</span> : null}
                {action.format === "metrics" ? <span className="badge">{t("settings.packages.metrics")}</span> : null}
                {action.access === "read" && action.method !== "GET" ? <span className="badge warn">{t("settings.packages.readsByPost")}</span> : null}
                {action.format === "image" && action.accept?.includes("svg") === true ? <span className="badge warn">{t("settings.packages.acceptsSvg")}</span> : null}
                {action.format === "metrics" ? <span className="detail-line muted">{t("settings.packages.keepsMetrics", { metrics: (action.metrics ?? []).join(", ") })}</span> : null}
                {action.format === "image" || action.format === "status" || action.fields.length === 0 ? null : <span className="detail-line muted">{t("settings.packages.keeps", { fields: action.fields.join(", ") })}</span>}
                {fixedBody(action) === "" ? null : <span className="detail-line muted">{t(action.bodyFormat === "form" ? "settings.packages.sendsForm" : "settings.packages.sends")} <code>{fixedBody(action)}</code></span>}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      <RepositoryPackages kind="widgets" onInstalled={packages.reload} />
      {removing === undefined ? null : (
        <ConfirmDialog title={t("settings.packages.removeTitle", { name: removing.manifest.title })} message={t("settings.packages.removeText")} confirmLabel={t("common.remove")}
          error={dialogError} onCancel={() => { setRemoving(undefined); setDialogError(undefined); }}
          onConfirm={() => change(() => deleteJson(`/api/admin/widget-packages/${removing.manifest.id}`), t("settings.packages.removedDone", { name: removing.manifest.title }))} />
      )}
    </section>
  );
}
