// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Shalar. The widget SDK is MIT-licensed (see widget-sdk/LICENSE); the rest of Calomir is AGPL-3.0-or-later.
/**
 * Purpose: The widget SDK: what a widget's UI uses to talk to Calomir from inside its sandboxed iframe.
 * Responsibilities: Announce the widget is ready and wait for its start-up data, apply the viewer's theme, run the
 *                   widget's declared actions through the host, report the content height, tell the widget how much
 *                   room it has (onSize, sizeBand), and keep the viewer's own and the widget's shared storage.
 * Public APIs: connect, WidgetHost, CallFailed, WidgetSize, SizeBand, sizeBand, SIZE_BANDS, plus the protocol types
 * Dependencies: ./protocol
 * Notes: Widgets never see API keys or service addresses and can't reach the network (CSP connect-src 'none'):
 *        everything goes through call(), which Calomir checks against the manifest and filters for the viewer.
 */
import { PROTOCOL, type CallError, type HostMessage, type MediaFetched, type SharedStorageKeys, type StorageKeys, type StorageOperation, type WidgetInit, type WidgetMessage } from "./protocol.js";

export * from "./protocol.js";

/** An action the host refused or that the service failed. */
export class CallFailed extends Error {
  public constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "CallFailed";
  }
}

export interface CallOptions {
  /** Values for the action's `{name}` path segments: ids (letters, digits, "-" and "_"). Since 1.1.0. */
  readonly path?: Readonly<Record<string, unknown>>;
  readonly query?: Readonly<Record<string, unknown>>;
  readonly body?: Readonly<Record<string, unknown>>;
}

/** How much room a widget has, by its frame's width: one column (narrow), about two (medium), or more (wide). */
export type SizeBand = "narrow" | "medium" | "wide";

/** Where the bands start, in CSS pixels of the frame's width: medium from 560, wide from 960. */
export const SIZE_BANDS: Readonly<{ medium: number; wide: number }> = { medium: 560, wide: 960 };

/** The band a frame this wide is in. */
export function sizeBand(width: number): SizeBand {
  return width >= SIZE_BANDS.wide ? "wide" : width >= SIZE_BANDS.medium ? "medium" : "narrow";
}

/** The frame's size now: its width and height in CSS pixels and its band. */
export interface WidgetSize {
  readonly width: number;
  readonly height: number;
  readonly band: SizeBand;
}

export interface WidgetHost {
  readonly init: WidgetInit;
  /** Runs one of the manifest's actions against one of the widget's services. */
  call<T = unknown>(action: string, service: string, options?: CallOptions): Promise<T>;
  /** Tells the host how tall the content is (it sizes the frame). */
  resize(height: number): void;
  /** Reports the document's height now and whenever it changes. */
  autoResize(): void;
  /**
   * Calls `listener` with the frame's size now and whenever it changes (the window resizes, the admin changes the
   * widget's width, a phone turns): lay out for the room you have, e.g. a list when narrow and a grid when wide. A
   * phone is always narrow. Returns a function that stops listening. Since 1.3.0.
   */
  onSize(listener: (size: WidgetSize) => void): () => void;
  /**
   * Asks Calomir to open `url` in a new tab: allowed on the widget's services' own addresses and on the https:// link
   * prefixes its manifest declares. Call it from a click (browsers block tabs opened otherwise). Since 1.1.0.
   */
  openLink(url: string): void;
  /** The viewer's own storage, if the widget declares it (since 1.1.0). See WidgetStorage. */
  readonly storage: WidgetStorage;
  /** Storage shared by everyone who sees the widget, if it declares it (since 1.2.0). See SharedStorage. */
  readonly sharedStorage: SharedStorage;
  /**
   * Watches one of the manifest's live `streams` on one of the widget's services: `listener` runs each time the
   * service says the stream's actions changed, so call them again then (Calomir never sends the data itself).
   * Resolves once watching, with a function that stops; fails with CallFailed when the stream can't be watched
   * here. Keep a slow poll as well: a stream can drop, and Calomir reconnects it on its own. Since 1.4.0.
   */
  live(stream: string, service: string, listener: () => void): Promise<() => void>;
  /**
   * Plays a media address (what a `format: "media"` call answers) in an <audio> or <video>: a song, a video, a live
   * stream. For HLS (`hls: true`): natively where the browser can, else through hls.js, which only `loadHls` brings in,
   * e.g. `loadHls: () => import("hls.js")`, so a widget's bundler puts it in a chunk of its own that only loads where
   * it's needed. Resolves with a function that stops playback. Since 1.5.0.
   */
  play(element: HTMLMediaElement, address: string, options?: PlayOptions): Promise<() => void>;
  /** host.play() for a <video>, by the name it had first. Since 1.5.0. */
  video(element: HTMLMediaElement, address: string, options?: PlayOptions): Promise<() => void>;
}

/** How host.play() plays an address. */
export interface PlayOptions {
  /** The address is an HLS playlist (an action with `"media": "hls"`). */
  readonly hls?: boolean;
  /** Loads hls.js (its module, whose default export is the Hls class), for browsers without native HLS. */
  readonly loadHls?: () => Promise<{ readonly default: HlsClass }>;
}

/** What host.play() needs of hls.js. */
export interface HlsClass {
  new (config: { readonly enableWorker: boolean; readonly loader: unknown }): { loadSource(url: string): void; attachMedia(media: HTMLMediaElement): void; destroy(): void };
  isSupported(): boolean;
}

/** Fetches a media address through Calomir's page (a widget can't fetch anything itself). */
type MediaFetch = (address: string, range: string | undefined, as: "bytes" | "text") => Promise<MediaFetched>;

/** The parts of hls.js's loader interface the bridge loader uses. */
interface LoaderContext { readonly url: string; readonly responseType: string; readonly rangeStart?: number; readonly rangeEnd?: number }
interface LoaderCallbacks {
  onSuccess(response: { readonly url: string; readonly data: ArrayBuffer | string; readonly code: number }, stats: LoaderStats, context: LoaderContext, details: null): void;
  onError(error: { readonly code: number; readonly text: string }, context: LoaderContext, details: null, stats: LoaderStats): void;
}
interface LoaderStats {
  aborted: boolean; loaded: number; total: number; retry: number; chunkCount: number; bwEstimate: number;
  loading: { start: number; first: number; end: number }; parsing: { start: number; end: number }; buffering: { start: number; first: number; end: number };
}

const newStats = (): LoaderStats => ({
  aborted: false, loaded: 0, total: 0, retry: 0, chunkCount: 0, bwEstimate: 0,
  loading: { start: 0, first: 0, end: 0 }, parsing: { start: 0, end: 0 }, buffering: { start: 0, first: 0, end: 0 },
});

/**
 * A loader for hls.js that fetches through Calomir's page: playlists, segments and keys all come over the bridge, so
 * the widget never touches the network (its frame allows none).
 */
function bridgeLoader(fetchMedia: MediaFetch): unknown {
  return class BridgeLoader {
    public stats: LoaderStats = newStats();
    public context: LoaderContext | undefined;
    private stopped = false;

    public load(context: LoaderContext, _config: unknown, callbacks: LoaderCallbacks): void {
      this.context = context;
      this.stats = newStats();
      this.stats.loading.start = performance.now();
      // hls.js makes addresses absolute against the frame's; Calomir's page takes its own path.
      const address = new URL(context.url, location.href).pathname;
      const end = context.rangeEnd ?? 0;
      const range = end > 0 ? `bytes=${String(context.rangeStart ?? 0)}-${String(end - 1)}` : (context.rangeStart ?? 0) > 0 ? `bytes=${String(context.rangeStart)}-` : undefined;
      fetchMedia(address, range, context.responseType === "arraybuffer" ? "bytes" : "text").then((fetched) => {
        if (this.stopped) {
          return;
        }
        const size = typeof fetched.data === "string" ? fetched.data.length : fetched.data.byteLength;
        const now = performance.now();
        this.stats.loading.first = now;
        this.stats.loading.end = now;
        this.stats.loaded = size;
        this.stats.total = size;
        callbacks.onSuccess({ url: context.url, data: fetched.data, code: fetched.status }, this.stats, context, null);
      }, (error: unknown) => {
        if (!this.stopped) {
          callbacks.onError({ code: 0, text: error instanceof Error ? error.message : "failed" }, context, null, this.stats);
        }
      });
    }

    public abort(): void {
      this.stopped = true;
      this.stats.aborted = true;
    }

    public destroy(): void {
      this.stopped = true;
    }
  };
}

/**
 * Storage shared by everyone who sees the widget (a household's list), within the manifest's size. Everyone reads it;
 * only viewers who may change data write (`writable`). A write over the size fails with CallFailed code
 * "storage_full"; removing and shrinking always work. Changes others make show on the next read.
 */
export interface SharedStorage {
  /** False for widgets whose manifest has no `sharedStorage`; the methods then fail. */
  readonly available: boolean;
  /** Whether this viewer may write (set and remove). */
  readonly writable: boolean;
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<SharedStorageKeys>;
}

/**
 * Per-user storage, within the limits the admin set. Values are JSON. A write that would go over a limit fails with
 * CallFailed code "storage_full" and changes nothing; removing and shrinking always work.
 */
export interface WidgetStorage {
  /** False for signed-out visitors, and for widgets whose manifest has no `storage`; the methods then fail. */
  readonly available: boolean;
  /** The value stored at `key`, or undefined. */
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  keys(): Promise<StorageKeys>;
}

/**
 * The private channel to Calomir's page: the port that came with init. Everything after "ready" goes over it, so
 * nothing but this document can speak for the widget (a page the frame navigated to has no port).
 */
let channel: MessagePort | undefined;

function post(message: WidgetMessage): void {
  channel?.postMessage(message);
}

function applyTheme(init: WidgetInit): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(init.theme.vars)) {
    if (name.startsWith("--")) {
      root.style.setProperty(name, value);
    }
  }
  root.dataset["mode"] = init.theme.mode;
  root.style.colorScheme = init.theme.mode;
  root.lang = init.locale;
}

/** Plays a media address in an <audio> or <video>, through hls.js for HLS where the browser can't (host.play()). */
async function play(element: HTMLMediaElement, address: string, options: PlayOptions, fetchMedia: MediaFetch): Promise<() => void> {
  const stop = (): void => {
    element.removeAttribute("src");
    element.load();
  };
  if (options.hls !== true || element.canPlayType("application/vnd.apple.mpegurl") !== "" || options.loadHls === undefined) {
    element.src = address;
    return stop;
  }
  const Hls = (await options.loadHls()).default;
  if (!Hls.isSupported()) {
    element.src = address;
    return stop;
  }
  // No worker: the widget's sandbox doesn't allow them, and a player's work here is small. Every request goes through
  // Calomir's page.
  const player = new Hls({ enableWorker: false, loader: bridgeLoader(fetchMedia) });
  player.loadSource(address);
  player.attachMedia(element);
  return (): void => { player.destroy(); };
}

/** Waits for the host's start-up data. Call once, as early as possible. */
export function connect(): Promise<WidgetHost> {
  const pending = new Map<string, { resolve: (data: unknown) => void; reject: (error: CallFailed) => void }>();
  /** Live streams watched, by stream and service: their listeners. */
  const watchers = new Map<string, Set<() => void>>();
  let counter = 0;
  /** Messages from Calomir's page, over the private channel. */
  const receive = (event: MessageEvent<unknown>): void => {
    if (typeof event.data !== "object" || event.data === null || (event.data as { protocol?: unknown }).protocol !== PROTOCOL) {
      return;
    }
    const message = event.data as HostMessage;
    if (message.type === "init") {
      return;
    }
    if (message.type === "changed") {
      watchers.get(`${message.stream}\u0000${message.service}`)?.forEach((listener) => { listener(); });
      return;
    }
    const waiting = pending.get(message.requestId);
    pending.delete(message.requestId);
    if (message.ok) {
      waiting?.resolve(message.data);
    } else {
      const error: CallError = message.error;
      waiting?.reject(new CallFailed(error.code, error.message));
    }
  };

  return new Promise<WidgetHost>((resolveHost) => {
    // "ready" goes to the page around the frame; its answer, init, brings the port everything else uses.
    const onInit = (event: MessageEvent<unknown>): void => {
      const message: unknown = event.data;
      const port = event.ports[0];
      if (event.source !== window.parent || port === undefined || typeof message !== "object" || message === null) {
        return;
      }
      const init = message as Partial<HostMessage>;
      if (init.protocol !== PROTOCOL || init.type !== "init") {
        return;
      }
      window.removeEventListener("message", onInit);
      channel = port;
      port.onmessage = receive;
      applyTheme(init as WidgetInit);
      resolveHost(createHost(init as WidgetInit));
    };
    window.addEventListener("message", onInit);
    window.parent.postMessage({ protocol: PROTOCOL, type: "ready" } satisfies WidgetMessage, "*");
  });

  function createHost(init: WidgetInit): WidgetHost {
    let lastHeight = 0;
    const resize = (height: number): void => {
      const rounded = Math.ceil(height);
      if (rounded !== lastHeight) {
        lastHeight = rounded;
        post({ protocol: PROTOCOL, type: "resize", height: rounded });
      }
    };
    const request = (operation: StorageOperation): Promise<unknown> => new Promise<unknown>((resolve, reject) => {
      counter += 1;
      const requestId = `r${String(counter)}`;
      pending.set(requestId, { resolve, reject });
      post({ protocol: PROTOCOL, type: "storage", requestId, ...operation });
    });
    const fetchMedia: MediaFetch = (address, range, as) => new Promise<MediaFetched>((resolve, reject) => {
      counter += 1;
      const requestId = `r${String(counter)}`;
      pending.set(requestId, { resolve: (data) => { resolve(data as MediaFetched); }, reject });
      post({ protocol: PROTOCOL, type: "mediaFetch", requestId, address, as, ...(range === undefined ? {} : { range }) });
    });
    const storage: WidgetStorage = {
      available: init.storage === true,
      get: async <T>(key: string): Promise<T | undefined> => {
        const answer = (await request({ op: "get", key })) as { found: boolean; value?: unknown };
        return answer.found ? (answer.value as T) : undefined;
      },
      set: async (key: string, value: unknown): Promise<void> => { await request({ op: "set", key, value }); },
      remove: async (key: string): Promise<void> => { await request({ op: "remove", key }); },
      keys: async (): Promise<StorageKeys> => (await request({ op: "keys" })) as StorageKeys,
    };
    const sharedStorage: SharedStorage = {
      available: init.sharedStorage !== undefined,
      writable: init.sharedStorage === "write",
      get: async <T>(key: string): Promise<T | undefined> => {
        const answer = (await request({ op: "get", key, scope: "shared" })) as { found: boolean; value?: unknown };
        return answer.found ? (answer.value as T) : undefined;
      },
      set: async (key: string, value: unknown): Promise<void> => { await request({ op: "set", key, value, scope: "shared" }); },
      remove: async (key: string): Promise<void> => { await request({ op: "remove", key, scope: "shared" }); },
      keys: async (): Promise<SharedStorageKeys> => (await request({ op: "keys", scope: "shared" })) as SharedStorageKeys,
    };
    return {
      init,
      storage,
      sharedStorage,
      call: <T>(action: string, service: string, options: CallOptions = {}): Promise<T> => new Promise<T>((resolve, reject) => {
        counter += 1;
        const requestId = `r${String(counter)}`;
        pending.set(requestId, { resolve: (data) => { resolve(data as T); }, reject });
        post({ protocol: PROTOCOL, type: "call", requestId, action, service, ...(options.path === undefined ? {} : { path: options.path }), ...(options.query === undefined ? {} : { query: options.query }), ...(options.body === undefined ? {} : { body: options.body }) });
      }),
      resize,
      openLink: (url: string): void => {
        post({ protocol: PROTOCOL, type: "openLink", url });
      },
      play: (element: HTMLMediaElement, address: string, options: PlayOptions = {}): Promise<() => void> => play(element, address, options, fetchMedia),
      video: (element: HTMLMediaElement, address: string, options: PlayOptions = {}): Promise<() => void> => play(element, address, options, fetchMedia),
      live: async (stream: string, service: string, listener: () => void): Promise<() => void> => {
        const key = `${stream}\u0000${service}`;
        let listeners = watchers.get(key);
        if (listeners === undefined) {
          await new Promise<unknown>((resolve, reject) => {
            counter += 1;
            const requestId = `r${String(counter)}`;
            pending.set(requestId, { resolve, reject });
            post({ protocol: PROTOCOL, type: "live", requestId, stream, service });
          });
          listeners = watchers.get(key) ?? new Set<() => void>();
          watchers.set(key, listeners);
        }
        const own = listeners;
        own.add(listener);
        return (): void => {
          own.delete(listener);
          if (own.size === 0 && watchers.get(key) === own) {
            watchers.delete(key);
            post({ protocol: PROTOCOL, type: "liveStop", stream, service });
          }
        };
      },
      autoResize: (): void => {
        // Measure the content, not the document: the document is never shorter than the frame, so it couldn't shrink.
        const report = (): void => {
          const style = getComputedStyle(document.body);
          resize(Math.ceil(document.body.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom)));
        };
        new ResizeObserver(report).observe(document.body);
        report();
      },
      onSize: (listener: (size: WidgetSize) => void): (() => void) => {
        // The frame is the widget's window, so its size is the window's.
        let last = "";
        const report = (): void => {
          const size: WidgetSize = { width: window.innerWidth, height: window.innerHeight, band: sizeBand(window.innerWidth) };
          const key = `${String(size.width)}x${String(size.height)}`;
          if (key !== last) {
            last = key;
            listener(size);
          }
        };
        window.addEventListener("resize", report);
        report();
        return (): void => { window.removeEventListener("resize", report); };
      },
    };
  }
}
