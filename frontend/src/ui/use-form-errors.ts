/**
 * Purpose: A form dialog's field errors: its own checks before saving, then the server's answer.
 * Responsibilities: Turn the parent's last failure (a new Failure object per failed save) into FormErrors with the
 *                   form's wording; run the form's own required-field check; show whichever came last.
 * Public APIs: Failure, useFormErrors
 * Dependencies: react, ../api/field-issues, ./form-errors
 * Notes: The parent page saves and keeps the failure (pages share one save helper across dialogs); the dialog knows
 *        its fields. A failure is wrapped in an object so the same error twice still counts as a new attempt.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { FieldIssue } from "../api/field-issues.js";
import { formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "./form-errors.js";

/** What a failed save threw, as the parent hands it to the dialog. */
export interface Failure {
  readonly caught: unknown;
}

export interface FormErrorState {
  readonly errors: FormErrors;
  /** The form's own check: shows `missing` and returns false, or clears it and returns true (go ahead and save). */
  readonly check: (missing: readonly FieldIssue[]) => boolean;
}

export function useFormErrors(spec: FormSpec, failure: Failure | undefined): FormErrorState {
  const specRef = useRef(spec);
  specRef.current = spec;
  const [server, setServer] = useState<FormErrors>(NO_ERRORS);
  const [local, setLocal] = useState<FormErrors | undefined>(undefined);
  useEffect(() => {
    setLocal(undefined);
    setServer(failure === undefined ? NO_ERRORS : formErrorsFrom(failure.caught, specRef.current));
  }, [failure]);
  const check = useCallback((missing: readonly FieldIssue[]): boolean => {
    if (missing.length > 0) {
      setLocal(formErrors(missing, specRef.current));
      return false;
    }
    setLocal(undefined);
    return true;
  }, []);
  return { errors: local ?? server, check };
}
