/**
 * Purpose: The server's per-field validation issues, as the interface reads them.
 * Responsibilities: Read `error.fields` from an error response safely; match a concrete path such as
 *                   "settings.services.1.name" against a form's pattern ("settings.services.*.name"); turn issues
 *                   into messages through a translate function, with per-form overrides.
 * Public APIs: FieldIssue, FieldIssueCode, readFieldIssues, patternOf, messageFor, FieldMessages
 * Dependencies: none (pure, so it can be unit tested without a browser)
 * Notes: Mirrors FieldIssue in src/errors/app-errors.ts; the server is the authority.
 */
export type FieldIssueCode =
  | "required" | "too_short" | "too_long" | "too_small" | "too_big" | "invalid_url" | "invalid_email" | "invalid_format"
  | "invalid_choice" | "unknown_field" | "duplicate" | "invalid";

const CODES: ReadonlySet<string> = new Set<FieldIssueCode>([
  "required", "too_short", "too_long", "too_small", "too_big", "invalid_url", "invalid_email", "invalid_format",
  "invalid_choice", "unknown_field", "duplicate", "invalid",
]);

export interface FieldIssue {
  readonly path: string;
  readonly code: FieldIssueCode;
  readonly limit?: number;
}

/** The valid entries of an error response's `fields`, anything malformed dropped. */
export function readFieldIssues(raw: unknown): FieldIssue[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((item: unknown): FieldIssue[] => {
    if (typeof item !== "object" || item === null) {
      return [];
    }
    const { path, code, limit } = item as Record<string, unknown>;
    if (typeof path !== "string" || typeof code !== "string" || !CODES.has(code)) {
      return [];
    }
    return [typeof limit === "number" ? { path, code: code as FieldIssueCode, limit } : { path, code: code as FieldIssueCode }];
  });
}

/** A path with its list positions replaced by "*": "settings.services.1.name" → "settings.services.*.name". */
export function patternOf(path: string): string {
  return path.split(".").map((part) => (/^\d+$/.test(part) ? "*" : part)).join(".");
}

/** Per-form wording for some codes, e.g. { required: "Enter a name." }. */
export type FieldMessages = Partial<Record<FieldIssueCode, string>>;

/** The message for one issue: the form's own wording if it has one, else `translate`'s default for its code. */
export function messageFor(issue: FieldIssue, translate: (code: FieldIssueCode, limit: number) => string, own: FieldMessages = {}): string {
  return own[issue.code] ?? translate(issue.code, issue.limit ?? 0);
}
