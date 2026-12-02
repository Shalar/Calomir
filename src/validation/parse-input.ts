/**
 * Purpose: Validates untrusted input against a zod schema.
 * Responsibilities: Return the parsed value or throw InvalidInputError with readable issues and, per field, a
 *                   machine-readable code (FieldIssue) that the interface translates.
 * Public APIs: parseInput, fieldIssueOf
 * Dependencies: zod, ../errors/app-errors
 * Notes: Use for every request body, query and header the server reads. Inputs are read only to tell "missing"
 *        from "wrong type"; they never reach the response or the log.
 */
import type { z } from "zod";
import { InvalidInputError, type FieldIssue, type FieldIssueCode } from "../errors/app-errors.js";

type ZodIssue = z.core.$ZodIssue;

function isEmpty(input: unknown): boolean {
  return input === undefined || input === null || (typeof input === "string" && input.trim() === "");
}

function codeOf(issue: ZodIssue): { code: FieldIssueCode; limit?: number } {
  switch (issue.code) {
    case "invalid_type":
      return { code: isEmpty(issue.input) ? "required" : "invalid" };
    case "too_small": {
      const limit = Number(issue.minimum);
      if (issue.origin === "string" || issue.origin === "array" || issue.origin === "set") {
        // Failing a minimum of one means it's empty (for text, after trimming).
        return limit <= 1 ? { code: "required" } : { code: "too_short", limit };
      }
      return { code: "too_small", limit };
    }
    case "too_big": {
      const limit = Number(issue.maximum);
      return issue.origin === "string" || issue.origin === "array" || issue.origin === "set" ? { code: "too_long", limit } : { code: "too_big", limit };
    }
    case "invalid_format":
      if (isEmpty(issue.input)) {
        return { code: "required" }; // An empty address, id or email is missing rather than malformed.
      }
      return { code: issue.format === "url" ? "invalid_url" : issue.format === "email" ? "invalid_email" : "invalid_format" };
    case "invalid_value":
    case "invalid_union": // None of the allowed shapes or values matched, e.g. a schedule that isn't offered.
      return { code: "invalid_choice" };
    case "unrecognized_keys":
      return { code: "unknown_field" };
    default:
      return { code: "invalid" };
  }
}

/** The machine-readable form of one zod issue, its path prefixed with `prefix` (e.g. ["settings"]). */
export function fieldIssueOf(issue: ZodIssue, prefix: readonly (string | number)[] = []): FieldIssue {
  const { code, limit } = codeOf(issue);
  const path = [...prefix, ...issue.path.map((part) => (typeof part === "symbol" ? String(part.description) : part))].join(".");
  return limit === undefined || Number.isNaN(limit) ? { path, code } : { path, code, limit };
}

/**
 * Parses `value` or throws InvalidInputError. `prefix` places a nested part's paths within the whole request
 * body, e.g. a widget's settings, validated on their own, at ["settings"].
 */
export function parseInput<T>(schema: z.ZodType<T>, value: unknown, prefix: readonly (string | number)[] = []): T {
  const parsed = schema.safeParse(value, { reportInput: true });
  if (parsed.success) {
    return parsed.data;
  }
  const issues = parsed.error.issues.map((issue) => {
    const path = [...prefix, ...issue.path.map(String)];
    return path.length > 0 ? `${path.join(".")}: ${issue.message}` : issue.message;
  });
  throw new InvalidInputError("The request is invalid.", issues, parsed.error.issues.map((issue) => fieldIssueOf(issue, prefix)));
}
