/**
 * Purpose: Small JSON client for the dashboard API.
 * Responsibilities: Send JSON with the right headers, parse responses, and turn error bodies into ApiError
 *                   (with the per-field issues of invalid input); give a translated message for any caught error.
 * Public APIs: ApiError, getJson, postJson, putJson, patchJson, deleteJson, errorText, fieldIssueText
 * Dependencies: fetch, ../i18n/i18n, ./field-issues
 * Notes: Writes always send Content-Type: application/json; the server rejects anything else. Validator text
 *        from the server is never shown: field issues are translated from their codes.
 */
import { i18n } from "../i18n/i18n.js";
import en from "../i18n/locales/en.json" with { type: "json" };
import { messageFor, readFieldIssues, type FieldIssue, type FieldIssueCode } from "./field-issues.js";

export class ApiError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly issues: readonly string[],
    /** The whole parsed error response, e.g. `current` on a stale write. */
    public readonly body?: unknown,
    /** Invalid input: what is wrong with each field (see field-issues). */
    public readonly fields: readonly FieldIssue[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface ErrorBody {
  readonly error?: { readonly code?: unknown; readonly message?: unknown; readonly issues?: unknown; readonly fields?: unknown };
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
      readFieldIssues(error?.fields),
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

type FieldName = keyof typeof en.errors.fieldNames;

const isFieldName = (name: string): name is FieldName => Object.hasOwn(en.errors.fieldNames, name);

/** The translated default message for a field issue code. */
export function fieldIssueText(code: FieldIssueCode, limit: number): string {
  return i18n.t(`errors.field.${code}`, { limit });
}

/** A field's name for messages that aren't shown next to the field: from the catalog, else the path's last word. */
function fieldName(path: string): string {
  const last = path.split(".").filter((part) => !/^\d+$/.test(part)).at(-1) ?? "";
  if (last === "") {
    return i18n.t("errors.wholeRequest");
  }
  return isFieldName(last) ? i18n.t(`errors.fieldNames.${last}`) : last;
}

/** A user-facing, translated message for a caught error. Forms that show issues next to fields use ui/form-errors. */
export function errorText(caught: unknown): string {
  if (caught instanceof ApiError) {
    if (caught.fields.length > 0) {
      const list = caught.fields.map((issue) => i18n.t("errors.fieldIssue", { field: fieldName(issue.path), message: messageFor(issue, fieldIssueText) }));
      return [i18n.t("errors.invalidInput"), ...list].join(" ");
    }
    // A package repository's failures have a code per reason, worded here.
    if (caught.code.startsWith("repository_")) {
      return i18n.t(`errors.repository.${caught.code.slice("repository_".length)}`, { defaultValue: caught.message });
    }
    // The server's generic answers carry no detail worth showing in English.
    if (caught.code === "internal" || caught.code === "http_error") {
      return i18n.t("errors.generic");
    }
    return [caught.message, ...caught.issues].join(" ");
  }
  return i18n.t("errors.generic");
}
