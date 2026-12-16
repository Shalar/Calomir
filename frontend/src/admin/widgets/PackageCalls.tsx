/**
 * Purpose: The calls in a widget package's review: what each lets the widget do, as the server works it out.
 * Responsibilities: For each call: the request (method, path, service), whether it reads or changes data, what the
 *                   widget chooses in it (marked when it can write anything it likes, or reach a whole folder), what it
 *                   always sends, what comes back (fields, metrics, an image, a status), and the per-group filters; and
 *                   the live streams Calomir keeps open for it.
 * Public APIs: PackageCalls, PackageStreams
 * Dependencies: i18next (types), react-i18next, ./widget-admin-types
 * Notes: Read only; the server enforces all of it (widget-permissions.ts, outbound-call.service.ts).
 */
import type { TFunction } from "i18next";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { CallPermission, ChosenValue, StreamPermission } from "./widget-admin-types.js";

/** What a chosen value can be, in words: a relative path reaches a folder, open values are anything at all. */
function chosenText(t: TFunction, value: ChosenValue): string {
  switch (value.type) {
    case "path": return t("settings.packages.chosen.path", { below: value.below === undefined || value.below === "" ? "/" : value.below });
    case "enum": return t("settings.packages.chosen.enum", { choices: (value.choices ?? []).join(", ") });
    case "id": return t("settings.packages.chosen.id");
    case "name": return t("settings.packages.chosen.name");
    case "datetime": return t("settings.packages.chosen.datetime");
    case "boolean": return t("settings.packages.chosen.boolean");
    case "integer": return t("settings.packages.chosen.integer");
    case "number": return t("settings.packages.chosen.number");
    case "ids": return t("settings.packages.chosen.ids");
    case "names": return t("settings.packages.chosen.names");
    case "keys": return t("settings.packages.chosen.keys");
    case "object": return t("settings.packages.chosen.object");
    default: return t("settings.packages.chosen.text");
  }
}

function Chosen(props: { readonly value: ChosenValue }): JSX.Element {
  const { t } = useTranslation();
  const { value } = props;
  const what = chosenText(t, value);
  return <li className={value.open ? "warn-text" : undefined}><code>{value.name}</code> {what}</li>;
}

function Call(props: { readonly call: CallPermission }): JSX.Element {
  const { t } = useTranslation();
  const { call } = props;
  const answer = call.format === "image" ? t("settings.packages.image") : call.format === "media" ? (call.media === "video" ? t("settings.packages.media.video") : call.media === "audio" ? t("settings.packages.media.audio") : call.media === "hls" ? t("settings.packages.media.hls") : call.media === "live" ? t("settings.packages.media.live") : t("settings.packages.media.camera")) : call.format === "status" ? t("settings.packages.statusCheck")
    : call.format === "metrics" ? t("settings.packages.keepsMetrics", { metrics: call.keeps.join(", ") })
      : call.keeps.length === 0 ? null : t("settings.packages.keeps", { fields: call.keeps.join(", ") });
  return (
    <li>
      <code>{call.method} {call.path === "" ? "/" : call.path}</code> {t("settings.packages.on", { service: call.service })}
      {call.access === "write" ? <span className="badge warn">{t("settings.packages.writes")}</span> : <span className="badge">{t("settings.packages.reads")}</span>}
      {call.format === "feed" ? <span className="badge">{t("settings.packages.format.feed")}</span> : null}
      {call.format === "xml" ? <span className="badge">{t("settings.packages.format.xml")}</span> : null}
      {call.format === "ics" ? <span className="badge">{t("settings.packages.format.ics")}</span> : null}
      {call.svg ? <span className="badge warn">{t("settings.packages.acceptsSvg")}</span> : null}
      {call.filters.length === 0 ? null : <span className="badge">{t("settings.packages.filtered", { filters: call.filters.join(", ") })}</span>}
      {call.people.length === 0 ? null : <span className="badge">{t("settings.packages.people", { fields: call.people.join(", ") })}</span>}
      {call.chosen.length === 0 ? null : (
        <span className="detail-line">{t("settings.packages.chooses")}<ul className="chosen-list">{call.chosen.map((value) => <Chosen key={`${value.where}:${value.name}`} value={value} />)}</ul></span>
      )}
      {call.sends === "" ? null : <span className="detail-line muted">{t(call.bodyFormat === "form" ? "settings.packages.sendsForm" : "settings.packages.sends")} <code>{call.sends}</code></span>}
      {answer === null ? null : <span className="detail-line muted">{answer}</span>}
      {call.scopedBy === undefined ? null : <span className="detail-line muted">{t("settings.packages.scopedBy", { action: call.scopedBy })}</span>}
      {call.maxFps === undefined ? null : <span className="detail-line muted">{t("settings.packages.maxFps", { fps: call.maxFps })}</span>}
    </li>
  );
}

export function PackageCalls(props: { readonly calls: readonly CallPermission[] }): JSX.Element {
  return <ul className="action-list">{props.calls.map((call) => <Call key={call.action} call={call} />)}</ul>;
}

/** The live streams: where Calomir keeps a connection open, what it sends there, and which calls a change refreshes. */
export function PackageStreams(props: { readonly streams: readonly StreamPermission[] }): JSX.Element {
  const { t } = useTranslation();
  return (
    <ul className="action-list">
      {props.streams.map((stream) => (
        <li key={stream.name}>
          <code>{stream.path === "" ? "/" : stream.path}</code> {t("settings.packages.on", { service: stream.service })}
          <span className="badge">{t(stream.protocol === "websocket" ? "settings.packages.stream.websocket" : "settings.packages.stream.events")}</span>
          {stream.sends.length === 0 ? null : <span className="detail-line muted">{t("settings.packages.sends")} <code>{stream.sends.join(" ")}</code></span>}
          <span className="detail-line muted">{t("settings.packages.stream.refreshes", { actions: stream.refresh.join(", ") })}</span>
        </li>
      ))}
    </ul>
  );
}
