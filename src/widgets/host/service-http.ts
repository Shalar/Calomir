/**
 * Purpose: Makes the actual HTTP request to an outside service for a widget.
 * Responsibilities: Send the request with the credential headers it's given (see service-credentials), refuse
 *                   redirects (so a credential never follows one to another host), time out, cap the response size,
 *                   and parse JSON, or return the raw bytes (images), or only how the service answered (status checks).
 * Public APIs: ServiceHttp, ServiceRequest, TextRequest, ServiceStatus, SERVICE_TIMEOUT_MS, MAX_RESPONSE_BYTES
 * Dependencies: node fetch, ../../errors/app-errors
 * Notes: Error messages name the service and the HTTP status or failure kind, never the URL (it may carry a
 *        path the admin considers private) or the key. Only OutboundCallService and the connection test call this.
 */
import { ServiceCallError } from "../../errors/app-errors.js";

export const SERVICE_TIMEOUT_MS = 10_000;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export interface ServiceRequest {
  /** Names the service in error messages, e.g. "Anime Sonarr". */
  readonly service: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly baseUrl: string;
  readonly path: string;
  readonly query: URLSearchParams;
  /** The credential's headers (from credentialHeaders). */
  readonly headers: Readonly<Record<string, string>>;
  /** Write actions only. */
  readonly body?: Readonly<Record<string, unknown>>;
}

/** A plain GET for a text document (an iCalendar feed), with the same limits as JSON calls. */
export interface TextRequest {
  readonly service: string;
  readonly url: string;
  readonly accept: string;
  /** The credential's headers, if it travels in headers. */
  readonly headers?: Readonly<Record<string, string>>;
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

export class ServiceHttp {
  /** A GET whose body is discarded unread: whether and how fast the service answers. Never throws for the service's answer. */
  public async status(request: Omit<ServiceRequest, "method" | "body" | "service">): Promise<ServiceStatus> {
    const url = `${request.baseUrl.replace(/\/+$/, "")}${request.path}${request.query.size > 0 ? `?${request.query.toString()}` : ""}`;
    const started = performance.now();
    try {
      const response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS), headers: { ...request.headers } });
      const ms = Math.round(performance.now() - started);
      await response.body?.cancel();
      return { up: response.status < 500, status: response.status, ms };
    } catch (error: unknown) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      return { up: false, status: null, ms: Math.round(performance.now() - started), error: timedOut ? "timeout" : "unreachable" };
    }
  }

  /** Fetches a text document (no redirects, a timeout and a size limit) and returns its body. */
  public async requestText(request: TextRequest): Promise<string> {
    const { service } = request;
    let response: Response;
    try {
      response = await fetch(request.url, {
        method: "GET", redirect: "manual", signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
        headers: { ...request.headers, Accept: request.accept },
      });
    } catch (error: unknown) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new ServiceCallError(timedOut ? `${service} didn't answer in time.` : `${service} couldn't be reached.`);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ServiceCallError(`${service} answered with a redirect, which isn't followed. Check the address.`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceCallError(`${service} answered with HTTP ${String(response.status)}.`);
    }
    return ServiceHttp.readLimited(service, response);
  }

  /** A GET for raw bytes (an image), refused above `maxBytes`; `accept` is sent as the Accept header. */
  public async requestBytes(request: Omit<ServiceRequest, "method" | "body"> & { readonly accept: string; readonly maxBytes: number }): Promise<Uint8Array> {
    const { service } = request;
    const url = `${request.baseUrl.replace(/\/+$/, "")}${request.path}${request.query.size > 0 ? `?${request.query.toString()}` : ""}`;
    let response: Response;
    try {
      response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS), headers: { ...request.headers, Accept: request.accept } });
    } catch (error: unknown) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new ServiceCallError(timedOut ? `${service} didn't answer in time.` : `${service} couldn't be reached.`);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ServiceCallError(`${service} answered with a redirect, which isn't followed. Check the connection's address.`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceCallError(`${service} answered with HTTP ${String(response.status)}.`);
    }
    return ServiceHttp.readBytes(service, response, request.maxBytes);
  }

  /** Sends the request and returns the parsed JSON body (null for an empty body). */
  public async requestJson(request: ServiceRequest): Promise<unknown> {
    const { service } = request;
    const url = `${request.baseUrl.replace(/\/+$/, "")}${request.path}${request.query.size > 0 ? `?${request.query.toString()}` : ""}`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: request.method,
        redirect: "manual",
        signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
        headers: {
          ...request.headers,
          Accept: "application/json",
          ...(request.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      });
    } catch (error: unknown) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new ServiceCallError(timedOut ? `${service} didn't answer in time.` : `${service} couldn't be reached.`);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new ServiceCallError(`${service} answered with a redirect, which isn't followed. Check the connection's address.`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      const hint = response.status === 401 ? " Check the secret it uses." : "";
      throw new ServiceCallError(`${service} answered with HTTP ${String(response.status)}.${hint}`);
    }
    const text = await ServiceHttp.readLimited(service, response);
    if (text.trim() === "") {
      return null;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ServiceCallError(`${service} didn't answer with JSON. Check the connection's address.`);
    }
  }

  private static async readLimited(service: string, response: Response): Promise<string> {
    return Buffer.from(await ServiceHttp.readBytes(service, response, MAX_RESPONSE_BYTES)).toString("utf8");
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
