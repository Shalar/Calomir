/**
 * Purpose: One widget on Home: its sandboxed iframe and the bridge to Calomir's API.
 * Responsibilities: Load the widget's UI in <iframe sandbox="allow-scripts"> (opaque origin: no cookies, no API
 *                   access), answer its "ready" with its start-up data, run its calls through the API, pass on changes
 *                   of the live streams it watches (widget-live), fetch media addresses for its player (the widget
 *                   can't fetch), size the
 *                   frame to its content up to its maximum height (beyond it the frame scrolls; on a phone it folds
 *                   behind "Show more" instead, so the page never has a scroll area inside it), tell the board how
 *                   tall the card is (for packing), and show a fallback if it doesn't start or misbehaves.
 * Public APIs: WidgetFrame
 * Dependencies: react, react-i18next, ../api/http, ../app/appearance, ./widget-bridge, ./widget-links, ./widget-live,
 *               ../shell/use-media-query, ../../../widget-sdk/protocol
 * Notes: Messages are accepted only from this frame's window with origin "null", and only answered, apart from
 *        "changed" for live streams the widget asked to watch. A theme or language change remounts the frame (key), which restarts it.
 */
import { useContext, useEffect, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, deleteJson, getJson, postJson, putJson } from "../api/http.js";
import { useAppearance } from "../app/appearance.js";
import type { WidgetSummary } from "../app/types.js";
import { PROTOCOL, type HostMessage, type MediaFetched, type WidgetInit } from "../../../widget-sdk/protocol.js";
import { parseWidgetMessage, themeForWidget } from "./widget-bridge.js";
import { watchLive } from "./widget-live.js";
import { WidgetLinkContext } from "./widget-links.js";
import { OwnSourcesDialog } from "./OwnSourcesDialog.js";
import { SignInDialog } from "./SignInDialog.js";
import { NARROW_QUERY, useMediaQuery } from "../shell/use-media-query.js";

const START_TIMEOUT_MS = 10_000;
/** The tallest a frame grows (the manifest's and admin's caps go no higher). */
const MAX_HEIGHT = 4000;
/** On a phone, a capped widget folds at most this tall until "Show more". */
const PHONE_FOLD = 480;
/** Space below each card on the packed board (its 1px rows have no gap of their own). */
const BOARD_GAP = 16;

type Start = Omit<WidgetInit, "locale" | "theme">;

/** The most a widget's player may ask the page for in one go (an HLS segment is far smaller). */
const MAX_MEDIA_FETCH = 64 * 1024 * 1024;

/** Fetches one of Calomir's media addresses for a widget's player: its status, range, and bytes or text. */
async function fetchMedia(address: string, range: string | undefined, as: "bytes" | "text"): Promise<MediaFetched> {
  const response = await fetch(address, { credentials: "omit", cache: "no-store", ...(range === undefined ? {} : { headers: { Range: range } }) });
  if (!response.ok) {
    throw new Error(`media ${String(response.status)}`);
  }
  if (Number(response.headers.get("content-length") ?? "0") > MAX_MEDIA_FETCH) {
    throw new Error("media too large");
  }
  const contentRange = response.headers.get("content-range");
  const data = as === "text" ? await response.text() : await response.arrayBuffer();
  return { status: response.status, data, ...(contentRange === null ? {} : { contentRange }) };
}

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
  const [state, setState] = useState<"starting" | "running" | "failed" | "stopped">("starting");
  const [attempt, setAttempt] = useState(0);
  /** "Your sources" is open; when it changed anything, the widget restarts to see its new services. */
  const [sources, setSources] = useState(false);
  const [signIn, setSignIn] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const narrow = useMediaQuery(NARROW_QUERY);
  const card = useRef<HTMLElement>(null);
  const [rows, setRows] = useState<number | undefined>(undefined);
  // The packed board places cards on 1px rows: each takes as many as it is tall, plus the gap below it.
  useEffect(() => {
    const element = card.current;
    if (element === null) {
      return undefined;
    }
    const observer = new ResizeObserver(() => { setRows(Math.ceil(element.getBoundingClientRect().height) + BOARD_GAP); });
    observer.observe(element);
    return (): void => { observer.disconnect(); };
  }, []);
  const mode = view.effective.mode;
  const language = i18n.language;

  useEffect(() => {
    setState("starting");
    let started = false;
    const timer = window.setTimeout(() => { if (!started) { setState("failed"); } }, START_TIMEOUT_MS);
    const reply = (target: Window, message: HostMessage): void => { target.postMessage(message, "*"); };
    /** The live streams this widget watches, and how to stop each. */
    const watching = new Map<string, () => void>();
    /**
     * A widget's frame loads its page once and says "ready" once. Anything more means it left its page (a sandboxed
     * frame stays sandboxed, so a page it navigated to could otherwise use this bridge, and send what it gets anywhere)
     * or started over: the frame is stopped, its bridge shut, and the admin told (the audit log).
     */
    let stopped = false;
    let readied = false;
    let loads = 0;
    const stop = (reason: "navigated" | "restarted"): void => {
      if (stopped) {
        return;
      }
      stopped = true;
      window.removeEventListener("message", onMessage);
      watching.forEach((unwatch) => { unwatch(); });
      watching.clear();
      setState("stopped");
      postJson(`/api/widgets/${widget.id}/stopped`, { reason }).catch(() => { /* the widget is stopped either way */ });
    };
    const element = frame.current;
    const onLoad = (): void => {
      loads += 1;
      if (loads > 1) {
        stop("navigated");
      }
    };
    element?.addEventListener("load", onLoad);
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (stopped) {
        return;
      }
      const target = frame.current?.contentWindow;
      if (target === null || target === undefined || event.source !== target || event.origin !== "null") {
        return;
      }
      const message = parseWidgetMessage(event.data);
      if (message === undefined) {
        return;
      }
      if (message.type === "ready") {
        if (readied) {
          stop("restarted");
          return;
        }
        readied = true;
        getJson<Start>(`/api/widgets/${widget.id}/start`).then((start) => {
          started = true;
          setState("running");
          reply(target, { protocol: PROTOCOL, type: "init", ...start, locale: language, theme: themeForWidget(mode) });
        }, () => { setState("failed"); });
      } else if (message.type === "resize") {
        setHeight(Math.max(widget.minHeight, Math.min(MAX_HEIGHT, Math.ceil(message.height))));
      } else if (message.type === "live") {
        // The server checks the stream as the viewer; this only passes on that it changed.
        const key = `${message.stream}:${message.service}`;
        if (!watching.has(key)) {
          const { stream, service } = message;
          watching.set(key, watchLive(widget.id, stream, service, () => { reply(target, { protocol: PROTOCOL, type: "changed", stream, service }); }));
        }
        reply(target, { protocol: PROTOCOL, type: "result", requestId: message.requestId, ok: true, data: null });
      } else if (message.type === "mediaFetch") {
        // A player in the widget (hls.js) needs a media address's bytes: the page fetches it (the widget can't fetch
        // anything), without cookies (the address is its own permission), and hands the bytes over.
        const { requestId, address, range, as } = message;
        void fetchMedia(address, range, as).then(
          (fetched) => { target.postMessage({ protocol: PROTOCOL, type: "result", requestId, ok: true, data: fetched } satisfies HostMessage, "*", typeof fetched.data === "string" ? [] : [fetched.data]); },
          () => { reply(target, { protocol: PROTOCOL, type: "result", requestId, ok: false, error: { code: "failed", message: "The media couldn't be loaded." } }); },
        );
      } else if (message.type === "liveStop") {
        const key = `${message.stream}:${message.service}`;
        watching.get(key)?.();
        watching.delete(key);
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
      element?.removeEventListener("load", onLoad);
      watching.forEach((unwatch) => { unwatch(); });
    };
  }, [widget.id, widget.minHeight, mode, language, attempt]);

  // Up to its maximum height: beyond it the frame scrolls, or on a phone folds (lower) behind "Show more".
  const cap = widget.maxHeight === null ? null : narrow ? Math.min(widget.maxHeight, PHONE_FOLD) : widget.maxHeight;
  const foldable = narrow && cap !== null && height > cap;
  // A phone gets the frame at full height, clipped by its wrapper while folded: nothing in it scrolls.
  const frameHeight = narrow || cap === null ? height : Math.min(height, cap);
  const folded = foldable && !expanded;
  return (
    <section ref={card} className={`widget card width-${widget.width}`} aria-label={widget.title}
      style={rows === undefined ? undefined : { ["--widget-rows" as string]: String(rows) }}>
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
      {state === "failed" || state === "stopped" ? (
        <div className="widget-fallback" role="alert">
          <p>{t(state === "stopped" ? "widgets.stopped" : "widgets.didntStart")}</p>
          <button type="button" className="secondary" onClick={() => { setAttempt(attempt + 1); }}>{t("widgets.tryAgain")}</button>
        </div>
      ) : (
        <div className={`widget-frame-box${folded ? " folded" : ""}`} style={folded ? { height: `${String(cap)}px` } : undefined}>
        <iframe
          key={`${mode}|${language}|${String(attempt)}`}
          ref={frame}
          className="widget-frame"
          title={widget.title}
          src={widget.ui}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          loading="lazy"
          style={{ height: `${String(frameHeight)}px` }}
        />
        </div>
      )}
      {foldable && state !== "failed" && state !== "stopped" ? (
        <button type="button" className="secondary small widget-more" aria-expanded={expanded} onClick={() => { setExpanded(!expanded); }}>
          <i className={`fa-solid ${expanded ? "fa-chevron-up" : "fa-chevron-down"}`} aria-hidden="true" /> {t(expanded ? "widgets.showLess" : "widgets.showMore")}
        </button>
      ) : null}
    </section>
  );
}
