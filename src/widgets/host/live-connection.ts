/**
 * Purpose: One live connection to a service: a WebSocket, or a server-sent event stream, kept open while anyone is
 *          watching, that reports when the service says something changed.
 * Responsibilities: Connect (asking for a fresh address, headers and messages each time, so a changed secret or an
 *                   expired session is picked up), send the stream's messages, tell changes from other messages,
 *                   report at most one change per `minSeconds` (the last of a burst always gets through), and
 *                   reconnect after a drop with a growing pause; reconnect hourly too, and report a change after any
 *                   reconnect, since things may have changed meanwhile.
 * Public APIs: LiveConnection, LiveEndpoint, LiveTransport, LiveHandlers, webSocketTransport, eventStreamTransport,
 *              isChange
 * Dependencies: undici (WebSocket), ./data-filters (valueAt), ./widget-streams (types)
 * Notes: Message content is only read to tell whether it's a change; it's never kept or passed on. Messages over
 *        1 MB count as changes without being read.
 */
import { WebSocket } from "undici";
import { valueAt } from "./data-filters.js";
import type { WidgetStream } from "./widget-streams.js";

/** Where and how to connect, worked out afresh for each connection. */
export interface LiveEndpoint {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Messages to send once connected (WebSocket only), already filled in. */
  readonly send: readonly string[];
}

export interface LiveHandlers {
  opened(): void;
  message(message: unknown): void;
  /** The connection ended or couldn't be made; `reason` says why (never a credential). */
  closed(reason: string): void;
}

/** Opens one connection; returns how to close it. */
export type LiveTransport = (endpoint: LiveEndpoint, handlers: LiveHandlers) => { close(): void };

const MAX_MESSAGE = 1024 * 1024;
const CONNECT_TIMEOUT_MS = 10_000;
const RETRY_FIRST_MS = 1000;
const RETRY_MAX_MS = 60_000;
/** A connection open this long counts as healthy: the next drop starts the pauses over. */
const HEALTHY_MS = 60_000;
const LIFETIME_MS = 60 * 60_000;

/** A message's text as JSON when it is JSON, else the text itself. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** Whether a message means a change, as the stream's `changes` says (without it, every message does). */
export function isChange(changes: WidgetStream["changes"], message: unknown): boolean {
  if (changes === undefined) {
    return true;
  }
  const value = valueAt(message, changes.field);
  return (typeof value === "string" || typeof value === "number" || typeof value === "boolean") && changes.values.includes(value);
}

/** A WebSocket (ws:// or wss://, from the endpoint's http:// or https:// address), with the endpoint's headers. */
export const webSocketTransport: LiveTransport = (endpoint, handlers) => {
  const url = endpoint.url.replace(/^http/i, "ws");
  let socket: WebSocket;
  try {
    socket = new WebSocket(url, { headers: { ...endpoint.headers } });
  } catch {
    handlers.closed("the address can't be used for a WebSocket");
    return { close: (): void => undefined };
  }
  let done = false;
  const finish = (reason: string): void => {
    if (!done) {
      done = true;
      clearTimeout(timeout);
      handlers.closed(reason);
    }
  };
  const timeout = setTimeout(() => { socket.close(); finish("it didn't answer within 10 seconds"); }, CONNECT_TIMEOUT_MS);
  socket.addEventListener("open", () => {
    clearTimeout(timeout);
    endpoint.send.forEach((message) => { socket.send(message); });
    handlers.opened();
  });
  socket.addEventListener("message", (event) => {
    const data: unknown = event.data;
    const text = typeof data === "string" ? data : data instanceof ArrayBuffer ? Buffer.from(data).toString("utf8") : "";
    handlers.message(text.length > MAX_MESSAGE ? undefined : parsed(text));
  });
  socket.addEventListener("error", () => { finish("the connection failed"); });
  socket.addEventListener("close", (event) => { finish(`it closed the connection (${String(event.code)})`); });
  return { close: (): void => { done = true; clearTimeout(timeout); socket.close(); } };
};

/** Server-sent events: each event is { event, data }, `data` read as JSON when it is JSON. */
export const eventStreamTransport: LiveTransport = (endpoint, handlers) => {
  const aborter = new AbortController();
  const state = { timedOut: false };
  const timeout = setTimeout(() => { state.timedOut = true; aborter.abort(); }, CONNECT_TIMEOUT_MS);
  void (async (): Promise<void> => {
    try {
      const response = await fetch(endpoint.url, { headers: { ...endpoint.headers, Accept: "text/event-stream" }, redirect: "error", signal: aborter.signal });
      clearTimeout(timeout);
      if (!response.ok || response.body === null) {
        handlers.closed(`it answered ${String(response.status)}`);
        return;
      }
      handlers.opened();
      const decoder = new TextDecoder();
      let buffer = "";
      let event = "message";
      let data: string[] = [];
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let end = buffer.search(/\r?\n/);
        while (end >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(buffer[end] === "\r" ? end + 2 : end + 1);
          if (line === "") {
            if (data.length > 0) {
              const text = data.join("\n");
              handlers.message(text.length > MAX_MESSAGE ? undefined : { event, data: parsed(text) });
            }
            event = "message";
            data = [];
          } else if (line.startsWith("event:")) {
            event = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
          }
          end = buffer.search(/\r?\n/);
        }
        if (buffer.length > MAX_MESSAGE) {
          // One unending line: count it as a change and drop it.
          handlers.message(undefined);
          buffer = "";
        }
      }
      handlers.closed("it ended the stream");
    } catch {
      clearTimeout(timeout);
      // After close() nobody is listening any more; LiveConnection ignores what a closed transport says.
      handlers.closed(state.timedOut ? "it didn't answer within 10 seconds" : "the connection failed");
    }
  })();
  return { close: (): void => { clearTimeout(timeout); aborter.abort(); } };
};

/** One stream's connection to one service entry. */
export class LiveConnection {
  private transport: { close(): void } | undefined;
  private retryMs = RETRY_FIRST_MS;
  private openedAt = 0;
  private connections = 0;
  private lastChange = 0;
  private pendingChange: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private lifetime: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  public constructor(
    private readonly stream: Pick<WidgetStream, "protocol" | "changes" | "minSeconds">,
    private readonly endpoint: () => Promise<LiveEndpoint>,
    private readonly onChange: () => void,
    private readonly onProblem: (reason: string) => void,
    private readonly open: LiveTransport = stream.protocol === "websocket" ? webSocketTransport : eventStreamTransport,
  ) {}

  public start(): void {
    void this.connect();
  }

  public stop(): void {
    this.stopped = true;
    clearTimeout(this.pendingChange);
    clearTimeout(this.retry);
    clearTimeout(this.lifetime);
    this.transport?.close();
    this.transport = undefined;
  }

  private async connect(): Promise<void> {
    if (this.isStopped()) {
      return;
    }
    let endpoint: LiveEndpoint;
    try {
      endpoint = await this.endpoint();
    } catch (error: unknown) {
      this.dropped(error instanceof Error ? error.message : "it couldn't be reached");
      return;
    }
    // Stopped while asking for the endpoint: don't connect after all.
    if (this.isStopped()) {
      return;
    }
    const handle: { current?: { close(): void } } = {};
    handle.current = this.open(endpoint, {
      opened: () => {
        if (this.transport !== handle.current) {
          return;
        }
        this.openedAt = Date.now();
        this.connections += 1;
        // After a reconnect, what the widget shows may be out of date.
        if (this.connections > 1) {
          this.changed();
        }
        this.lifetime = setTimeout(() => { handle.current?.close(); this.transport = undefined; void this.connect(); }, LIFETIME_MS);
      },
      message: (message) => {
        // A connection that was closed (or replaced) says nothing any more.
        if (this.transport !== handle.current) {
          return;
        }
        if (message === undefined || isChange(this.stream.changes, message)) {
          this.changed();
        }
      },
      closed: (reason) => {
        if (this.transport === handle.current) {
          this.transport = undefined;
          clearTimeout(this.lifetime);
          this.dropped(reason);
        }
      },
    });
    this.transport = handle.current;
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  private dropped(reason: string): void {
    if (this.stopped) {
      return;
    }
    if (this.openedAt !== 0 && Date.now() - this.openedAt >= HEALTHY_MS) {
      this.retryMs = RETRY_FIRST_MS;
    }
    this.openedAt = 0;
    this.onProblem(reason);
    this.retry = setTimeout(() => { void this.connect(); }, this.retryMs);
    this.retryMs = Math.min(RETRY_MAX_MS, this.retryMs * 2);
  }

  /** Reports a change now, or (inside the stream's minimum gap) once the gap is over. */
  private changed(): void {
    if (this.pendingChange !== undefined) {
      return;
    }
    const wait = this.stream.minSeconds * 1000 - (Date.now() - this.lastChange);
    const fire = (): void => {
      this.pendingChange = undefined;
      this.lastChange = Date.now();
      this.onChange();
    };
    if (wait <= 0) {
      fire();
    } else {
      this.pendingChange = setTimeout(fire, wait);
    }
  }
}
