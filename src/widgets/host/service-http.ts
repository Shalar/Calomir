/**
 * Purpose: Makes the actual HTTP request to an outside service for a widget.
 * Responsibilities: Send the request with the credential headers it's given (see service-credentials), a JSON or form
 *                   body if any, refuse redirects (so a credential never follows one to another host), time out, cap
 *                   the response size, and parse JSON, or return the raw bytes (images), or only how the service
 *                   answered (status checks); make sign-in requests and return what sessions keep from them.
 * Public APIs: ServiceHttp, ServiceRequest, TextRequest, ServiceStatus, SignInRequest, SignInAnswer,
 *              ServiceRejectedError, SERVICE_TIMEOUT_MS, MAX_RESPONSE_BYTES, joinUrl
 * Dependencies: node fetch, ./public-fetch (people's own sources), ../../errors/app-errors
 * Notes: Error messages name the service and the HTTP status or failure kind, never the URL (it may carry a
 *        path the admin considers private, or a key in its query) or the key. A refusal carries its status and
 *        headers (ServiceRejectedError) so a session can sign in again or answer a handshake. Only
 *        OutboundCallService, the sessions and the connection test call this.
 */
import { ServiceCallError } from "../../errors/app-errors.js";
import { isPrivateConnectionError, publicFetch } from "./public-fetch.js";

/**
 * `base` + `path` + `query`, keeping a query the base address already has (a private feed's token, a filled template)
 * exactly as written: it's joined as text, never parsed and re-encoded.
 */
export function joinUrl(base: string, path: string, query: URLSearchParams): string {
  const at = base.indexOf("?");
  const address = at < 0 ? base : base.slice(0, at);
  const own = at < 0 ? "" : base.slice(at + 1);
  const joined = path === "" ? address : `${address.replace(/\/+$/, "")}${path}`;
  const parts = [own, query.toString()].filter((part) => part !== "");
  return parts.length === 0 ? joined : `${joined}?${parts.join("&")}`;
}

export const SERVICE_TIMEOUT_MS = 10_000;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_SIGN_IN_BYTES = 64 * 1024;

export interface ServiceRequest {
  /** Names the service in error messages, e.g. "Anime Sonarr". */
  readonly service: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "PROPFIND" | "REPORT";
  readonly baseUrl: string;
  readonly path: string;
  /** The full query, a key placed in it included. */
  readonly query: URLSearchParams;
  /** The credential's and session's headers. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Readonly<Record<string, unknown>>;
  /** How the body is sent; JSON unless "form". */
  readonly bodyFormat?: "json" | "form";
  /** Sent as it is instead of `body`: an XML document built from the manifest's template. */
  readonly rawBody?: { readonly text: string; readonly contentType: string } | undefined;
  /** The action's fixed headers (SOAPAction, Depth); the credential's headers win over them. */
  readonly fixedHeaders?: Readonly<Record<string, string>> | undefined;
  /** Reach public addresses only (a person's own source, on an address its admin didn't allow). */
  readonly publicOnly?: boolean;
}

/** A plain GET for a text document (an iCalendar feed), with the same limits as JSON calls. */
export interface TextRequest {
  readonly service: string;
  readonly url: string;
  readonly accept: string;
  /** The credential's headers, if it travels in headers. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly publicOnly?: boolean;
}

/** How a service answered a status check. `up` means it answered below 500; the body is never read. */
export interface ServiceStatus {
  readonly up: boolean;
  /** The HTTP status, or null when nothing answered. */
  readonly status: number | null;
  /** Milliseconds until the response headers (or the failure). */
  readonly ms: number;
  /** Why nothing answered. */
  readonly error?: "timeout" | "unreachable";
}

export interface SignInRequest {
  readonly service: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Exactly one of these. */
  readonly form?: Readonly<Record<string, string>>;
  readonly json?: unknown;
  readonly publicOnly?: boolean;
}

/** What a sign-in answered: its status, headers (cookies as Set-Cookie values) and a small body. */
export interface SignInAnswer {
  readonly status: number;
  readonly headers: Headers;
  readonly cookies: readonly string[];
  readonly text: string;
}

/** The service answered, but not with success: its status and headers, for sessions to act on. */
export class ServiceRejectedError extends ServiceCallError {
  public constructor(message: string, public readonly status: number, public readonly responseHeaders: Headers) {
    super(message);
  }
}

export class ServiceHttp {
  /** A GET whose body is discarded unread: whether and how fast the service answers. Never throws for the service's answer. */
  public async status(request: Omit<ServiceRequest, "method" | "body" | "service" | "bodyFormat">): Promise<ServiceStatus> {
    const started = performance.now();
    try {
      const response = await ServiceHttp.fetcher(request.publicOnly)(ServiceHttp.urlOf(request), { method: "GET", redirect: "manual", signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS), headers: { ...request.headers } });
      const ms = Math.round(performance.now() - started);
      await response.body?.cancel();
      return { up: response.status < 500, status: response.status, ms };
    } catch (error: unknown) {
      return { up: false, status: null, ms: Math.round(performance.now() - started), error: ServiceHttp.timedOut(error) ? "timeout" : "unreachable" };
    }
  }

  /** Fetches a text document (no redirects, a timeout and a size limit) and returns its body. */
  public async requestText(request: TextRequest): Promise<string> {
    const response = await ServiceHttp.open(request.service, request.url, { method: "GET", headers: { ...request.headers, Accept: request.accept } }, request.publicOnly);
    return ServiceHttp.readText(request.service, response, MAX_RESPONSE_BYTES);
  }

  /** A GET for raw bytes (an image), refused above `maxBytes`; `accept` is sent as the Accept header. */
  public async requestBytes(request: Omit<ServiceRequest, "method" | "body" | "bodyFormat"> & { readonly accept: string; readonly maxBytes: number }): Promise<Uint8Array> {
    const response = await ServiceHttp.open(request.service, ServiceHttp.urlOf(request), { method: "GET", headers: { ...request.headers, Accept: request.accept } }, request.publicOnly);
    return ServiceHttp.readBytes(request.service, response, request.maxBytes);
  }

  /** Sends the request (with its declared body) and returns the answer as text: XML, or a metrics page. */
  public async requestDocument(request: ServiceRequest & { readonly accept: string }): Promise<string> {
    const body = ServiceHttp.bodyOf(request);
    const response = await ServiceHttp.open(request.service, ServiceHttp.urlOf(request), {
      method: request.method,
      headers: { ...request.fixedHeaders, ...request.headers, Accept: request.accept, ...(body === undefined ? {} : { "Content-Type": body.contentType }) },
      ...(body === undefined ? {} : { body: body.text }),
    }, request.publicOnly);
    return ServiceHttp.readText(request.service, response, MAX_RESPONSE_BYTES);
  }

  /** Sends the request and returns the parsed JSON body (null for an empty body). */
  public async requestJson(request: ServiceRequest): Promise<unknown> {
    const { service } = request;
    const body = ServiceHttp.bodyOf(request);
    const response = await ServiceHttp.open(service, ServiceHttp.urlOf(request), {
      method: request.method,
      headers: { ...request.fixedHeaders, ...request.headers, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": body.contentType }) },
      ...(body === undefined ? {} : { body: body.text }),
    }, request.publicOnly);
    const text = await ServiceHttp.readText(service, response, MAX_RESPONSE_BYTES);
    if (text.trim() === "") {
      return null;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ServiceCallError(`${service} didn't answer with JSON. Check the connection's address.`);
    }
  }

  /**
   * A sign-in request. Unlike the others it returns the answer whatever its status (the session decides what counts
   * as signed in), but still refuses redirects, times out and caps the body.
   */
  public async signIn(request: SignInRequest): Promise<SignInAnswer> {
    const form = request.form === undefined ? undefined : new URLSearchParams(request.form).toString();
    let response: Response;
    try {
      response = await ServiceHttp.fetcher(request.publicOnly)(request.url, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
        headers: { ...request.headers, Accept: "application/json, text/plain", "Content-Type": form === undefined ? "application/json" : "application/x-www-form-urlencoded" },
        body: form ?? JSON.stringify(request.json),
      });
    } catch (error: unknown) {
      throw ServiceHttp.unreachable(request.service, error);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ServiceCallError(`${request.service} answered its sign-in with a redirect, which isn't followed. Check the connection's address.`);
    }
    const text = await ServiceHttp.readText(request.service, response, MAX_SIGN_IN_BYTES);
    return { status: response.status, headers: response.headers, cookies: response.headers.getSetCookie(), text };
  }

  private static urlOf(request: { readonly baseUrl: string; readonly path: string; readonly query: URLSearchParams }): string {
    return joinUrl(request.baseUrl, request.path, request.query);
  }

  private static bodyOf(request: ServiceRequest): { readonly text: string; readonly contentType: string } | undefined {
    if (request.rawBody !== undefined) {
      return request.rawBody;
    }
    if (request.body === undefined) {
      return undefined;
    }
    if (request.bodyFormat === "form") {
      const form = new URLSearchParams();
      for (const [name, value] of Object.entries(request.body)) {
        form.set(name, typeof value === "string" ? value : JSON.stringify(value));
      }
      return { text: form.toString(), contentType: "application/x-www-form-urlencoded" };
    }
    return { text: JSON.stringify(request.body), contentType: "application/json" };
  }

  private static fetcher(publicOnly: boolean | undefined): (url: string, init: RequestInit) => Promise<Response> {
    return publicOnly === true ? publicFetch : fetch;
  }

  /** Why nothing answered: too slow, a private address a personal source may not reach, or anything else. */
  private static unreachable(service: string, error: unknown): ServiceCallError {
    if (isPrivateConnectionError(error)) {
      return new ServiceCallError(`${service} isn't on a public address. Its admin can allow that internal address for this widget.`);
    }
    return new ServiceCallError(ServiceHttp.timedOut(error) ? `${service} didn't answer in time.` : `${service} couldn't be reached.`);
  }

  private static timedOut(error: unknown): boolean {
    return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
  }

  /** Sends a request with no redirects and a timeout; anything but success becomes an error naming only the service. */
  private static async open(service: string, url: string, init: RequestInit, publicOnly?: boolean): Promise<Response> {
    let response: Response;
    try {
      response = await ServiceHttp.fetcher(publicOnly)(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS) });
    } catch (error: unknown) {
      throw ServiceHttp.unreachable(service, error);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ServiceCallError(`${service} answered with a redirect, which isn't followed. Check the connection's address.`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      const hint = response.status === 401 ? " Check the secret it uses." : "";
      throw new ServiceRejectedError(`${service} answered with HTTP ${String(response.status)}.${hint}`, response.status, response.headers);
    }
    return response;
  }

  private static async readText(service: string, response: Response, limit: number): Promise<string> {
    return Buffer.from(await ServiceHttp.readBytes(service, response, limit)).toString("utf8");
  }

  private static async readBytes(service: string, response: Response, limit: number): Promise<Uint8Array> {
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > limit) {
      await response.body?.cancel();
      throw new ServiceCallError(`${service} sent more data than a widget may use.`);
    }
    const reader = response.body?.getReader();
    if (reader === undefined) {
      return new Uint8Array();
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new ServiceCallError(`${service} sent more data than a widget may use.`);
      }
      chunks.push(value);
    }
    return new Uint8Array(Buffer.concat(chunks));
  }
}
