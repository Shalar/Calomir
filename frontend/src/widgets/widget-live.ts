/**
 * Purpose: The page's one connection for widgets' live streams: who watches what, and telling them when it changed.
 * Responsibilities: Keep the set of live streams the page's widgets watch, (re)open one EventSource to
 *                   /api/widgets/live for all of them when that set changes, pass on each "changed", and, after a
 *                   dropped connection, tell every watcher once (changes may have been missed meanwhile).
 * Public APIs: watchLive
 * Dependencies: none
 * Notes: One EventSource for every widget on Home (browsers allow few connections per site). The server checks each
 *        stream as the viewer; one it refuses just stays quiet, and the widget keeps its own slower polling.
 */

type Listener = () => void;

const watchers = new Map<string, Set<Listener>>();
let source: EventSource | undefined;
let reopening: number | undefined;

const keyOf = (widget: string, stream: string, service: string): string => `${widget}:${stream}:${service}`;

function tellAll(): void {
  watchers.forEach((listeners) => { listeners.forEach((listener) => { listener(); }); });
}

function open(): void {
  source?.close();
  source = undefined;
  if (watchers.size === 0) {
    return;
  }
  const query = new URLSearchParams();
  for (const key of watchers.keys()) {
    query.append("s", key);
  }
  const current = new EventSource(`/api/widgets/live?${query.toString()}`);
  let dropped = false;
  current.addEventListener("changed", (event: MessageEvent<string>) => {
    try {
      const said = JSON.parse(event.data) as { widget?: unknown; stream?: unknown; service?: unknown };
      watchers.get(keyOf(String(said.widget), String(said.stream), String(said.service)))?.forEach((listener) => { listener(); });
    } catch {
      // Not ours to understand; nothing to tell.
    }
  });
  current.addEventListener("error", () => { dropped = true; });
  current.addEventListener("open", () => {
    if (dropped) {
      dropped = false;
      tellAll();
    }
  });
  source = current;
}

/** Reopens the connection soon, so several widgets starting together share one reopening. */
function schedule(): void {
  window.clearTimeout(reopening);
  reopening = window.setTimeout(open, 100);
}

/** Watches a widget's live stream on one of its services; returns how to stop. */
export function watchLive(widget: string, stream: string, service: string, listener: Listener): () => void {
  const key = keyOf(widget, stream, service);
  let listeners = watchers.get(key);
  if (listeners === undefined) {
    listeners = new Set<Listener>();
    watchers.set(key, listeners);
    schedule();
  }
  const own = listeners;
  own.add(listener);
  return (): void => {
    own.delete(listener);
    if (own.size === 0 && watchers.get(key) === own) {
      watchers.delete(key);
      schedule();
    }
  };
}
