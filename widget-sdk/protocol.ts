// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Shalar. The widget SDK is MIT-licensed (see widget-sdk/LICENSE); the rest of Calomir is AGPL-3.0-or-later.
/**
 * Purpose: The messages between Calomir (the host page) and a widget in its sandboxed iframe: protocol "calomir-widget/2".
 * Responsibilities: Declare every message and its fields. Shared by the host bridge and the widget SDK.
 * Public APIs: PROTOCOL, HostMessage, WidgetMessage, WidgetInit, WidgetTheme, WidgetServiceInfo, CallError, MediaFetched
 * Dependencies: none (widgets bundle this file)
 * Notes: Version 2. The widget says "ready" to the page around its frame; the page answers init, with a MessagePort
 *        (a MessageChannel's) that carries everything after: calls, storage, live streams, media fetches, resizes and
 *        links from the widget, and results and "changed" from the page. Only the document that got the port can use
 *        it, so a page the frame navigated to (still sandboxed, still origin "null") can't speak for the widget; the
 *        page answers one "ready" per frame and stops a frame that says it again. A theme or language change reloads
 *        the widget. Messages are plain JSON (media bytes are transferred); the page validates everything it receives.
 */
export const PROTOCOL = "calomir-widget/2";

export interface WidgetServiceInfo {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  /** One of the viewer's own sources (since 1.1.0), as opposed to one the admin set up. */
  readonly personal?: boolean;
  /**
   * A service each person signs in to themselves (since 1.2.0): "needed" until the viewer signs in with Calomir's
   * Sign in button on the widget, "done" after. Calls to it fail with code "sign_in_needed" until then.
   */
  readonly signIn?: "needed" | "done";
}

export interface WidgetTheme {
  readonly mode: "dark" | "light";
  /** CSS custom properties from the viewer's theme, e.g. { "--color-surface": "rgb(36 31 63)" }. */
  readonly vars: Readonly<Record<string, string>>;
}

export interface WidgetInit {
  readonly widget: { readonly id: string; readonly title: string };
  /** The widget's plain settings (numbers, booleans, text, choices). Never secrets or service addresses. */
  readonly settings: Readonly<Record<string, string | number | boolean>>;
  readonly services: readonly WidgetServiceInfo[];
  /** True for signed-out visitors: hide or disable anything that changes data (the server refuses it anyway). */
  readonly readonly: boolean;
  /** The viewer's language, e.g. "en" or "de". */
  readonly locale: string;
  readonly theme: WidgetTheme;
  /** Whether this viewer has per-user storage here (the manifest declares it; signed-in viewers only). Since 1.1.0. */
  readonly storage?: boolean;
  /**
   * The widget's shared storage (since 1.2.0), if its manifest declares `sharedStorage`: "read" for viewers who may
   * only look, "write" for those who may change data.
   */
  readonly sharedStorage?: "read" | "write";
}

/** A per-user storage operation (since 1.1.0). Keys: 1 to 64 letters, digits, ".", "_" and "-". */
export type StorageOperation = (
  | { readonly op: "get"; readonly key: string }
  | { readonly op: "set"; readonly key: string; readonly value: unknown }
  | { readonly op: "remove"; readonly key: string }
  | { readonly op: "keys" }
) & {
  /** "shared": the widget's shared storage (since 1.2.0) instead of the viewer's own. */
  readonly scope?: "shared";
};

/** What the shared storage's keys() answers: its keys, and its use of the manifest's size, in bytes. */
export interface SharedStorageKeys {
  readonly keys: readonly string[];
  readonly used: number;
  readonly size: number;
}

/** What keys() answers: the viewer's keys and their use of the widget's limits, in bytes (total null: unlimited). */
export interface StorageKeys {
  readonly keys: readonly string[];
  readonly used: number;
  readonly perUser: number;
  readonly total: number | null;
}

export interface CallError {
  /** e.g. "sign_in_needed" (the viewer hasn't signed in to that service), "forbidden", "service_error". */
  readonly code: string;
  readonly message: string;
}

export type HostMessage =
  | ({ readonly protocol: typeof PROTOCOL; readonly type: "init" } & WidgetInit)
  | { readonly protocol: typeof PROTOCOL; readonly type: "result"; readonly requestId: string; readonly ok: true; readonly data: unknown }
  | { readonly protocol: typeof PROTOCOL; readonly type: "result"; readonly requestId: string; readonly ok: false; readonly error: CallError }
  /** A live stream the widget watches says its actions changed: call them again (since 1.4.0). */
  | { readonly protocol: typeof PROTOCOL; readonly type: "changed"; readonly stream: string; readonly service: string };

export type WidgetMessage =
  | { readonly protocol: typeof PROTOCOL; readonly type: "ready" }
  | {
    readonly protocol: typeof PROTOCOL;
    readonly type: "call";
    readonly requestId: string;
    readonly action: string;
    readonly service: string;
    /** Values for the action's `{name}` path segments (ids only). Since 1.1.0. */
    readonly path?: Readonly<Record<string, unknown>>;
    readonly query?: Readonly<Record<string, unknown>>;
    readonly body?: Readonly<Record<string, unknown>>;
  }
  | { readonly protocol: typeof PROTOCOL; readonly type: "resize"; readonly height: number }
  /** A per-user storage operation (since 1.1.0); answered like a call. */
  | ({ readonly protocol: typeof PROTOCOL; readonly type: "storage"; readonly requestId: string } & StorageOperation)
  /** Asks Calomir to open a link in a new tab (since 1.1.0); Calomir opens it only if the widget may. */
  | { readonly protocol: typeof PROTOCOL; readonly type: "openLink"; readonly url: string }
  /** Starts watching one of the manifest's live streams on one of the widget's services; answered like a call (since 1.4.0). */
  | { readonly protocol: typeof PROTOCOL; readonly type: "live"; readonly requestId: string; readonly stream: string; readonly service: string }
  /** Stops watching it (since 1.4.0). */
  | { readonly protocol: typeof PROTOCOL; readonly type: "liveStop"; readonly stream: string; readonly service: string }
  /**
   * Asks Calomir's page to fetch one of the media addresses it gave the widget (a player such as hls.js, which needs
   * the bytes; the widget can't fetch anything itself). Answered like a call, with a MediaFetched. Since 1.5.0.
   */
  | { readonly protocol: typeof PROTOCOL; readonly type: "mediaFetch"; readonly requestId: string; readonly address: string; readonly range?: string; readonly as: "bytes" | "text" };

/** What a mediaFetch answers: the status, the range it holds (for a ranged request), and the bytes or text. */
export interface MediaFetched {
  readonly status: number;
  readonly contentRange?: string;
  readonly data: ArrayBuffer | string;
}
