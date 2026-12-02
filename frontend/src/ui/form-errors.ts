/**
 * Purpose: Per-field errors for a form, from the server's refusal or from the form's own checks.
 * Responsibilities: Map field issues to the form's fields (by path pattern) with plain, translated messages and
 *                   the form's own wording; collect what no field claims into one general message; remember which
 *                   field to focus first.
 * Public APIs: FormErrors, NO_ERRORS, formErrors, formErrorsFrom, generalError, errorWithin, FormSpec
 * Dependencies: ../api/http, ../api/field-issues, ../i18n/i18n
 * Notes: The server stays the authority; local checks only save a round trip for obvious gaps (an empty
 *        required field). Never shows the server's validator text.
 */
import { ApiError, errorText, fieldIssueText } from "../api/http.js";
import { messageFor, patternOf, type FieldIssue, type FieldMessages } from "../api/field-issues.js";
import { i18n } from "../i18n/i18n.js";

/** The form's fields by path pattern ("title", "settings.services.*.url"), each with its own wording, if any. */
export type FormSpec = Readonly<Record<string, FieldMessages>>;

export interface FormErrors {
  /** Message per concrete path, e.g. "settings.services.1.name". */
  readonly fields: Readonly<Record<string, string>>;
  /** Shown at the top of the form (the dialog's alert): a summary, or what no field claims. */
  readonly general: string | undefined;
  /** The first path with an error, to bring into view and focus. */
  readonly first: string | undefined;
}

/** No errors. Each failed attempt makes a new FormErrors object, which Dialog takes as the cue to focus. */
export const NO_ERRORS: FormErrors = { fields: {}, general: undefined, first: undefined };

/** Errors from a list of field issues (the server's, or the form's own checks). */
export function formErrors(issues: readonly FieldIssue[], spec: FormSpec): FormErrors {
  const fields: Record<string, string> = {};
  const unclaimed: string[] = [];
  for (const issue of issues) {
    const own = spec[patternOf(issue.path)];
    if (own === undefined) {
      unclaimed.push(messageFor(issue, fieldIssueText));
    } else {
      fields[issue.path] ??= messageFor(issue, fieldIssueText, own);
    }
  }
  const first = Object.keys(fields)[0];
  const general = issues.length === 0 ? undefined : [i18n.t("errors.invalidInput"), ...unclaimed].join(" ");
  return { fields, general, first };
}

/** Errors for anything a save threw: field issues go next to their fields, everything else to the top. */
export function formErrorsFrom(caught: unknown, spec: FormSpec): FormErrors {
  if (caught instanceof ApiError && caught.fields.length > 0) {
    return formErrors(caught.fields, spec);
  }
  return generalError(errorText(caught));
}

/** An error about the form as a whole (e.g. someone else changed the entry meanwhile). */
export function generalError(message: string): FormErrors {
  return { fields: {}, general: message, first: undefined };
}

/** The error for `path` or anything inside it (e.g. "allowedOrigins" for "allowedOrigins.2"), for a field holding a list. */
export function errorWithin(errors: FormErrors, path: string): string | undefined {
  const found = Object.keys(errors.fields).find((key) => key === path || key.startsWith(`${path}.`));
  return found === undefined ? undefined : errors.fields[found];
}
