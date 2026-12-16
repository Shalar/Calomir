/**
 * Purpose: The host side of the widget protocol: checks what a sandboxed widget sends, and what we send back.
 * Responsibilities: Validate widget messages (shape, sizes, types) without trusting them, and collect the viewer's
 *                   theme as CSS custom properties for the widget.
 * Public APIs: parseWidgetMessage, themeForWidget, THEME_VARIABLES
 * Dependencies: ../../../widget-sdk/protocol, ../app/appearance
 * Notes: Widget code is untrusted: anything malformed is dropped. Only the theme's own custom properties are sent.
 */
import { PROTOCOL, type WidgetMessage, type WidgetTheme } from "../../../widget-sdk/protocol.js";
import { resolvedMode, type ModeChoice } from "../app/appearance.js";

/** Every theme token as a CSS custom property (src/themes/theme-contract.ts; a unit test keeps them in step). */
export const THEME_VARIABLES: readonly string[] = [
  "--color-background", "--color-surface", "--color-surface-strong", "--color-surface-raised", "--color-border-subtle",
  "--color-border-strong", "--color-text-primary", "--color-text-secondary", "--color-text-muted", "--color-accent",
  "--color-accent-soft", "--color-on-accent", "--color-on-danger", "--color-focus", "--color-overlay", "--color-danger", "--color-danger-soft",
  "--color-warning", "--color-warning-soft", "--color-success", "--color-success-soft", "--color-info", "--color-info-soft",
  "--shadow-raised", "--radius-card", "--radius-control",
];

const NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
/** A media address Calomir gave a widget (a session, and maybe one of its parts). */
const MEDIA_ADDRESS = /^\/api\/widget-media\/[A-Za-z0-9._-]{1,16000}(\/[A-Za-z0-9._-]{1,16000})?$/;
const MEDIA_RANGE = /^bytes=\d{0,15}-\d{0,15}$/;
const MAX_REQUEST_ID = 64;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The message, if it's a well-formed calomir-widget/1 message; otherwise undefined. */
const STORAGE_KEY = /^[A-Za-z0-9_.-]{1,64}$/;
const MAX_STORED_JSON = 16 * 1024 * 1024;

/** Whether a value is JSON of a size worth sending (the server checks the limits). */
function jsonSized(value: unknown): boolean {
  try {
    const json = JSON.stringify(value) as string | undefined;
    return json !== undefined && json.length <= MAX_STORED_JSON;
  } catch {
    return false;
  }
}

export function parseWidgetMessage(data: unknown): WidgetMessage | undefined {
  if (!isPlainObject(data) || data["protocol"] !== PROTOCOL) {
    return undefined;
  }
  switch (data["type"]) {
    case "ready":
      return { protocol: PROTOCOL, type: "ready" };
    case "resize": {
      const height = data["height"];
      return typeof height === "number" && Number.isFinite(height) ? { protocol: PROTOCOL, type: "resize", height } : undefined;
    }
    case "call": {
      const { requestId, action, service, path, query, body } = data;
      if (typeof requestId !== "string" || requestId.length === 0 || requestId.length > MAX_REQUEST_ID || typeof action !== "string" || !NAME.test(action)
        || typeof service !== "string" || service.length > 64 || (path !== undefined && !isPlainObject(path))
        || (query !== undefined && !isPlainObject(query)) || (body !== undefined && !isPlainObject(body))) {
        return undefined;
      }
      return {
        protocol: PROTOCOL, type: "call", requestId, action, service,
        ...(path === undefined ? {} : { path }),
        ...(query === undefined ? {} : { query }),
        ...(body === undefined ? {} : { body }),
      };
    }
    case "storage": {
      const { requestId, op, key, value } = data;
      if (typeof requestId !== "string" || requestId.length === 0 || requestId.length > MAX_REQUEST_ID) {
        return undefined;
      }
      // The widget's shared storage, or (anything else) the viewer's own.
      const scope = data["scope"] === "shared" ? { scope: "shared" as const } : {};
      if (op === "keys") {
        return { protocol: PROTOCOL, type: "storage", requestId, op, ...scope };
      }
      if (typeof key !== "string" || !STORAGE_KEY.test(key)) {
        return undefined;
      }
      if (op === "get" || op === "remove") {
        return { protocol: PROTOCOL, type: "storage", requestId, op, key, ...scope };
      }
      return op === "set" && jsonSized(value) ? { protocol: PROTOCOL, type: "storage", requestId, op, key, value, ...scope } : undefined;
    }
    case "live":
    case "liveStop": {
      const { requestId, stream, service } = data;
      if (typeof stream !== "string" || !NAME.test(stream) || typeof service !== "string" || service.length === 0 || service.length > 64) {
        return undefined;
      }
      if (data["type"] === "liveStop") {
        return { protocol: PROTOCOL, type: "liveStop", stream, service };
      }
      return typeof requestId === "string" && requestId.length > 0 && requestId.length <= MAX_REQUEST_ID ? { protocol: PROTOCOL, type: "live", requestId, stream, service } : undefined;
    }
    case "mediaFetch": {
      // Only Calomir's own media addresses, as Calomir gave them; the page fetches them, never the widget.
      const { requestId, address, range, as } = data;
      if (typeof requestId !== "string" || requestId.length === 0 || requestId.length > MAX_REQUEST_ID || typeof address !== "string" || !MEDIA_ADDRESS.test(address)
        || address.includes("..") || (range !== undefined && (typeof range !== "string" || !MEDIA_RANGE.test(range))) || (as !== "bytes" && as !== "text")) {
        return undefined;
      }
      return { protocol: PROTOCOL, type: "mediaFetch", requestId, address, as, ...(range === undefined ? {} : { range }) };
    }
    case "openLink": {
      const url = data["url"];
      return typeof url === "string" && url.length <= 2000 && /^https?:\/\//i.test(url) ? { protocol: PROTOCOL, type: "openLink", url } : undefined;
    }
    default:
      return undefined;
  }
}

/** The viewer's current theme, for a widget. */
export function themeForWidget(mode: ModeChoice): WidgetTheme {
  const style = getComputedStyle(document.documentElement);
  const vars: Record<string, string> = {};
  for (const name of THEME_VARIABLES) {
    const value = style.getPropertyValue(name).trim();
    if (value !== "") {
      vars[name] = value;
    }
  }
  return { mode: resolvedMode(mode), vars };
}
