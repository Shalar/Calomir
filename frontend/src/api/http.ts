/**
 * Purpose: Small JSON client for the dashboard API.
 * Responsibilities: Send JSON with the right headers, parse responses, and turn error bodies into ApiError.
 * Public APIs: ApiError, getJson, postJson, putJson, patchJson, deleteJson, errorText
 * Dependencies: fetch
 * Notes: Writes always send Content-Type: application/json; the server rejects anything else.
 */
export class ApiError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly issues: readonly string[],
    /** The whole parsed error response, e.g. `current` on a stale write. */
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ErrorBody {
  readonly error?: { readonly code?: unknown; readonly message?: unknown; readonly issues?: unknown };
}

async function request<T>(method: string, path: string, body: unknown, headers: Record<string, string>): Promise<T> {
  const allHeaders: Record<string, string> = { Accept: "application/json", ...headers };
  const init: RequestInit = { method, headers: allHeaders, credentials: "same-origin" };
  if (method !== "GET") {
    allHeaders["Content-Type"] = "application/json";
    init.body = JSON.stringify(body ?? {});
  }
  const response = await fetch(path, init);
  if (response.status === 204) {
    return undefined as T;
  }
  const parsed: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = (parsed as ErrorBody).error;
    const issues = Array.isArray(error?.issues) ? error.issues.filter((issue): issue is string => typeof issue === "string") : [];
    throw new ApiError(
      response.status,
      typeof error?.code === "string" ? error.code : "http_error",
      typeof error?.message === "string" ? error.message : `Request failed (${String(response.status)}).`,
      issues,
      parsed,
    );
  }
  return parsed as T;
}

export function getJson<T>(path: string, headers: Record<string, string> = {}): Promise<T> {
  return request<T>("GET", path, undefined, headers);
}

export function postJson<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return request<T>("POST", path, body, headers);
}

export function putJson<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return request<T>("PUT", path, body, headers);
}

export function patchJson<T>(path: string, body: unknown): Promise<T> {
  return request<T>("PATCH", path, body, {});
}

/** DELETE still sends a JSON body ({} by default): the server's cross-site rule requires the content type. */
export function deleteJson<T>(path: string, body: unknown = {}): Promise<T> {
  return request<T>("DELETE", path, body, {});
}

/** A user-facing message for a caught error. */
export function errorText(caught: unknown): string {
  if (caught instanceof ApiError) {
    return [caught.message, ...caught.issues].join(" ");
  }
  return "Something went wrong.";
}
