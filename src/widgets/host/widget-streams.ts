/**
 * Purpose: A widget's live streams: connections Calomir keeps to a service (a WebSocket, or server-sent events) so it
 *          can tell the widget the moment something changes, instead of the widget asking every few seconds.
 * Responsibilities: The `streams` schema of a manifest and its checks against the manifest's services and actions.
 * Public APIs: streamSchema, WidgetStream, streamIssues, STREAM_SECRET
 * Dependencies: zod, ./manifest-names, ./service-kinds, ./widget-actions (types)
 * Notes: A stream never carries data to the widget: Calomir only says which of its read actions changed, and the
 *        widget calls them again, through the same path as any call (fields kept, filters, people views). The
 *        connection is Calomir's, made with the service's secret like a call, and shared by everyone who sees that
 *        widget's entry. "{secret}" in a sent message stands for a key (Home Assistant's auth message): it goes only
 *        to the service's own address, over the connection Calomir opened there.
 */
import { z } from "zod";
import { fieldPath, fixedPath } from "./manifest-names.js";
import { urlTypeOf, type ServiceKind } from "./service-kinds.js";
import type { WidgetAction } from "./widget-actions.js";

/** In a message a stream sends, the service's key (key secrets only). */
export const STREAM_SECRET = "{secret}";

const key = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, "Use camelCase letters and digits, starting with a letter.");
const sentMessage = z.unknown().refine((value) => {
  const text = JSON.stringify(value) as string | undefined;
  return text !== undefined && text.length <= 4000;
}, "A message a stream sends must be JSON, at most 4000 characters.");

export const streamSchema = z.object({
  name: key,
  service: key,
  /** "websocket", or "events" for server-sent events (text/event-stream). */
  protocol: z.enum(["websocket", "events"]),
  /** Added to the service's address, like an action's path (ws:// or wss:// for a WebSocket, as the address is http or https). */
  path: fixedPath.refine((path) => !path.includes("{"), "A stream's path is fixed: it takes no values."),
  /** Messages sent once connected (a WebSocket only), in order: a subscription, an auth message with "{secret}". */
  send: z.array(sentMessage).max(10).default([]),
  /**
   * Which incoming messages mean a change: those whose `field` holds one of `values` (Moonraker's "method":
   * "notify_status_update"). Without it, every message does. A WebSocket message is its JSON (or its text); a
   * server-sent event is { "event": its name, "data": its JSON or text }.
   */
  changes: z.object({ field: fieldPath, values: z.array(z.union([z.string().max(200), z.number(), z.boolean()])).min(1).max(50) }).strict().optional(),
  /** The read actions of the same service that a change refreshes: the widget is told to call them again. */
  refresh: z.array(key).min(1).max(20),
  /** The widget hears at most one change per this many seconds (the last one in a burst always gets through). */
  minSeconds: z.number().min(0.25).max(3600).default(1),
}).strict();

export type WidgetStream = z.infer<typeof streamSchema>;

/** Whether a JSON value holds the "{secret}" placeholder anywhere. */
function mentionsSecret(value: unknown): boolean {
  return (JSON.stringify(value) as string | undefined ?? "").includes(STREAM_SECRET);
}

/** The manifest's problems with its streams, as sentences. */
export function streamIssues(streams: readonly WidgetStream[], services: Readonly<Record<string, ServiceKind>>, actions: readonly WidgetAction[]): string[] {
  const issues: string[] = [];
  const names = new Set<string>();
  for (const stream of streams) {
    const issue = (text: string): void => { issues.push(`Stream "${stream.name}" ${text}`); };
    if (names.has(stream.name)) {
      issue("is declared twice.");
    }
    names.add(stream.name);
    const service = Object.hasOwn(services, stream.service) ? services[stream.service] : undefined;
    if (service === undefined) {
      issue(`uses service kind "${stream.service}", which isn't declared in services.`);
      continue;
    }
    if (service.userSignIn === true) {
      issue("is for a service each person signs in to themselves; streams are shared by everyone who sees the widget, so they use an admin's secret.");
    }
    if (urlTypeOf(service) === "full" && stream.path !== "") {
      issue(`adds a path, but service "${stream.service}" reads its full address as it is.`);
    }
    if (service.secret.type === "login" && service.secret.digest === true) {
      issue("is for a service that takes HTTP Digest, which answers one request at a time and can't open a stream.");
    }
    if (stream.protocol === "events" && stream.send.length > 0) {
      issue("sends messages, which only a WebSocket can.");
    }
    if (stream.send.some(mentionsSecret) && !(service.secret.type === "key" && service.secret.session === undefined)) {
      issue(`puts ${STREAM_SECRET} in a message, which only a service whose secret is a key (without a sign-in) can.`);
    }
    for (const name of stream.refresh) {
      const action = actions.find((candidate) => candidate.name === name);
      if (action?.service !== stream.service || action.access !== "read") {
        issue(`refreshes "${name}", which must be a read action of service "${stream.service}".`);
      }
    }
  }
  return issues;
}
