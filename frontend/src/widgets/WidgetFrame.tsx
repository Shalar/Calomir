/**
 * Purpose: One widget on Home: its sandboxed iframe and the bridge to Calomir's API.
 * Responsibilities: Load the widget's UI in <iframe sandbox="allow-scripts"> (opaque origin: no cookies, no API
 *                   access), answer its "ready" with its start-up data, run its calls through the API, size the
 *                   frame to its content, and show a fallback if it doesn't start or misbehaves.
 * Public APIs: WidgetFrame
 * Dependencies: react, react-i18next, ../api/http, ../app/appearance, ./widget-bridge, ./widget-links,
 *               ../../../widget-sdk/protocol
 * Notes: Messages are accepted only from this frame's window with origin "null", and only answered: nothing is
 *        posted to the frame unprompted. A theme or language change remounts the frame (key), which restarts it.
 */
import { useContext, useEffect, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, deleteJson, getJson, postJson, putJson } from "../api/http.js";
import { useAppearance } from "../app/appearance.js";
import type { WidgetSummary } from "../app/types.js";
import { PROTOCOL, type HostMessage, type WidgetInit } from "../../../widget-sdk/protocol.js";
import { parseWidgetMessage, themeForWidget } from "./widget-bridge.js";
import { WidgetLinkContext } from "./widget-links.js";
import { OwnSourcesDialog } from "./OwnSourcesDialog.js";
import { SignInDialog } from "./SignInDialog.js";

const START_TIMEOUT_MS = 10_000;
const MAX_HEIGHT = 2000;

type Start = Omit<WidgetInit, "locale" | "theme">;

export function WidgetFrame(props: { readonly widget: WidgetSummary }): JSX.Element {
  const { widget } = props;
  const { t, i18n } = useTranslation();
  const { view } = useAppearance();
  const frame = useRef<HTMLIFrameElement>(null);
  // The shell's opener changes with the menu; a ref keeps the message listener from restarting the widget.
  const opener = useContext(WidgetLinkContext);
  const openLink = useRef(opener);
  useEffect(() => { openLink.current = opener; }, [opener]);
  const [height, setHeight] = useState(widget.minHeight);
  const [state, setState] = useState<"starting" | "running" | "failed">("starting");
  const [attempt, setAttempt] = useState(0);
  /** "Your sources" is open; when it changed anything, the widget restarts to see its new services. */
  const [sources, setSources] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const mode = view.effective.mode;
  const language = i18n.language;

  useEffect(() => {
    setState("starting");
    let started = false;
    const timer = window.setTimeout(() => { if (!started) { setState("failed"); } }, START_TIMEOUT_MS);
    const reply = (target: Window, message: HostMessage): void => { target.postMessage(message, "*"); };
    const onMessage = (event: MessageEvent<unknown>): void => {
      const target = frame.current?.contentWindow;
      if (target === null || target === undefined || event.source !== target || event.origin !== "null") {
        return;
      }
      const message = parseWidgetMessage(event.data);
      if (message === undefined) {
        return;
      }
      if (message.type === "ready") {
        getJson<Start>(`/api/widgets/${widget.id}/start`).then((start) => {
          started = true;
          setState("running");
          reply(target, { protocol: PROTOCOL, type: "init", ...start, locale: language, theme: themeForWidget(mode) });
        }, () => { setState("failed"); });
      } else if (message.type === "resize") {
        setHeight(Math.max(widget.minHeight, Math.min(MAX_HEIGHT, Math.ceil(message.height))));
      } else if (message.type === "openLink") {
        // In a menu app's frame when the link belongs to one, else a new tab; the server checks it either way.
        openLink.current(widget.id, message.url);
      } else if (message.type === "storage") {
        // The viewer's own storage, or the widget's shared storage; the server takes the user from the session and
        // checks who may write and the limits.
        const base = `/api/widgets/${encodeURIComponent(widget.id)}/${message.scope === "shared" ? "shared-storage" : "storage"}`;
        const at = message.op === "keys" ? base : `${base}/${encodeURIComponent(message.key)}`;
        answer(target, message.requestId, message.op === "keys" || message.op === "get" ? getJson<unknown>(at)
          : message.op === "set" ? putJson(at, { value: message.value }).then(() => null)
            : deleteJson(at).then(() => null));
      } else {
        const { requestId, action, service, path, query, body } = message;
        answer(target, requestId, postJson<{ data: unknown }>(`/api/widgets/${widget.id}/actions/${action}`, { service, ...(path === undefined ? {} : { path }), ...(query === undefined ? {} : { query }), ...(body === undefined ? {} : { body }) }).then((result) => result.data));
      }
    };
    /** Answers a call or storage request with its data, or the server's refusal (code and message). */
    function answer(target: Window, requestId: string, work: Promise<unknown>): void {
      work.then(
        (data) => { reply(target, { protocol: PROTOCOL, type: "result", requestId, ok: true, data }); },
        (caught: unknown) => {
          const error = caught instanceof ApiError ? { code: caught.code, message: caught.message } : { code: "failed", message: "The request failed." };
          reply(target, { protocol: PROTOCOL, type: "result", requestId, ok: false, error });
        },
      );
    }
    window.addEventListener("message", onMessage);
    return (): void => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    };
  }, [widget.id, widget.minHeight, mode, language, attempt]);

  return (
    <section className={`widget card${widget.wide ? " wide" : ""}`} aria-label={widget.title}>
      <div className="widget-head">
        <h2 className="widget-title">{widget.title}</h2>
        {widget.signIn ? (
          <button type="button" className="secondary small" onClick={() => { setSignIn(true); }}>
            <i className="fa-solid fa-right-to-bracket" aria-hidden="true" /> {t("widgets.signIn.open")}
          </button>
        ) : null}
        {widget.ownSources ? (
          <button type="button" className="secondary small" onClick={() => { setSources(true); }}>
            <i className="fa-solid fa-plug" aria-hidden="true" /> {t("widgets.sources.open")}
          </button>
        ) : null}
      </div>
      {signIn ? <SignInDialog widgetId={widget.id} title={widget.title} onClose={(changed) => { setSignIn(false); if (changed) { setAttempt((current) => current + 1); } }} /> : null}
      {sources ? <OwnSourcesDialog widgetId={widget.id} title={widget.title} onClose={(changed) => { setSources(false); if (changed) { setAttempt((current) => current + 1); } }} /> : null}
      {state === "failed" ? (
        <div className="widget-fallback" role="alert">
          <p>{t("widgets.didntStart")}</p>
          <button type="button" className="secondary" onClick={() => { setAttempt(attempt + 1); }}>{t("widgets.tryAgain")}</button>
        </div>
      ) : (
        <iframe
          key={`${mode}|${language}|${String(attempt)}`}
          ref={frame}
          className="widget-frame"
          title={widget.title}
          src={widget.ui}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          loading="lazy"
          style={{ height: `${String(height)}px` }}
        />
      )}
    </section>
  );
}
