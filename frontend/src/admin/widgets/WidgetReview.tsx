/**
 * Purpose: Everything a widget package may do, as an admin reviews it before approving: in Widgets → Installation and
 *          in the first step of adding a widget, the same in both.
 * Responsibilities: Show the package's description, checksum and the Calomir version it needs; each service and how
 *                   its secret is sent (header, query, sign-in session, template, each person's own sign-in, OAuth);
 *                   where it can reach (only its services' addresses) and which links it may open; its storage; every
 *                   call (PackageCalls: method, path, reads or writes, chosen values, kept fields, item scope, media);
 *                   its live streams; and, when it relays media, this instance's limits on that.
 * Public APIs: WidgetReview
 * Dependencies: react, react-i18next, ../../api/http, ../use-resource, ./PackageCalls, ./widget-admin-types
 * Notes: Read only: approving is the caller's explicit button. The server enforces all of it
 *        (widget-permissions.ts, outbound-call.service.ts, media-*.ts).
 */
import { useCallback, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { getJson } from "../../api/http.js";
import { useResource } from "../use-resource.js";
import { PackageCalls, PackageStreams } from "./PackageCalls.js";
import type { LoginSession, MediaLimitsView, PackageView } from "./widget-admin-types.js";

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

/** This instance's media limits, for a package that relays media. */
function MediaLimitsLine(): JSX.Element | null {
  const { t } = useTranslation();
  const limits = useResource(useCallback(() => getJson<MediaLimitsView>("/api/admin/widget-packages/media-limits"), []));
  if (limits.data === undefined) {
    return null;
  }
  const { streamsPerViewer, streamsPerWidget, maxMbps } = limits.data;
  return (
    <p className="muted">
      {t("settings.packages.mediaLimits", { perViewer: streamsPerViewer, perWidget: streamsPerWidget })}{" "}
      {maxMbps === null ? t("settings.packages.mediaNoCap") : t("settings.packages.mediaCap", { mbps: maxMbps })}
    </p>
  );
}

export function WidgetReview(props: { readonly pkg: PackageView }): JSX.Element {
  const { t } = useTranslation();
  const { pkg } = props;
  const { manifest } = pkg;
  const links = manifest.links ?? [];
  return (
    <div className="widget-review">
      <p>{manifest.description}</p>
      {pkg.sha256 === null ? null : <p className="muted">SHA-256 <code>{pkg.sha256}</code></p>}
      {manifest.requires?.["calomir"] === undefined ? null : <p className="muted">{t("settings.packages.requiresCalomir", { version: manifest.requires["calomir"] })}</p>}
      <h3>{t("settings.packages.services")}</h3>
      {Object.keys(manifest.services).length === 0 ? <p className="muted">{t("settings.packages.noServices")}</p> : (
        <ul>{Object.entries(manifest.services).map(([kind, service]) => (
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
      )}
      <p className="muted">{t("settings.packages.reachesOnly")}</p>
      {manifest.storage === undefined ? null : <p className="muted">{t("settings.packages.storage", { purpose: manifest.storage.purpose, size: Math.round(manifest.storage.perUser / 1024) })}</p>}
      {manifest.sharedStorage === undefined ? null : <p className="muted">{t("settings.packages.sharedStorage", { purpose: manifest.sharedStorage.purpose, size: Math.round(manifest.sharedStorage.size / 1024) })}</p>}
      <p className="muted">{links.length === 0 ? t("settings.packages.linksServicesOnly") : <>{t("settings.packages.linksAlso")} {links.map((link) => <code key={link} className="origin">{link}</code>)}</>}</p>
      <h3>{t("settings.packages.calls")}</h3>
      {pkg.calls.length === 0 ? <p className="muted">{t("settings.packages.noCalls")}</p> : <PackageCalls calls={pkg.calls} />}
      {pkg.calls.some((call) => call.format === "media") ? <MediaLimitsLine /> : null}
      {pkg.streams.length === 0 ? null : (
        <>
          <h3>{t("settings.packages.streams")}</h3>
          <p className="muted">{t("settings.packages.streamsIntro")}</p>
          <PackageStreams streams={pkg.streams} />
        </>
      )}
    </div>
  );
}
