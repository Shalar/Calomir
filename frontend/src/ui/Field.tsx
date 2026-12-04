/**
 * Purpose: One labelled form field with its help text and error, used by every Settings form.
 * Responsibilities: Render the label (marked "(optional)" for free text that may stay empty), the control (given the
 *                   ids and ARIA attributes to wire up), help text and the field's error; mark the control
 *                   aria-required and aria-invalid and describe it by its help and error.
 * Public APIs: Field, FieldControlProps
 * Dependencies: react, react-i18next
 * Notes: Required fields don't use the native `required` attribute: the browser's own bubbles would appear in its
 *        language, not the user's. The form checks and shows the message itself.
 */
import type { JSX, ReactNode } from "react";
import { useTranslation } from "react-i18next";

/** Spread onto the input, select or textarea. */
export interface FieldControlProps {
  readonly id: string;
  readonly "aria-required"?: true;
  readonly "aria-invalid"?: true;
  readonly "aria-describedby"?: string;
}

interface FieldProps {
  readonly id: string;
  readonly label: string;
  /** Must be filled in: the control is marked aria-required. */
  readonly required?: boolean;
  /** May stay empty: the label says "(optional)". Fields with a default value are neither. */
  readonly optional?: boolean;
  /** Keeps the label for screen readers only (e.g. in a compact row of fields). */
  readonly hideLabel?: boolean;
  /** Plain text, or text with markup such as <code> (no controls: it is read out as the control's description). */
  readonly help?: ReactNode;
  readonly error?: string | undefined;
  readonly className?: string;
  readonly children: (control: FieldControlProps) => ReactNode;
}

export function Field(props: FieldProps): JSX.Element {
  const { t } = useTranslation();
  const helpId = props.help === undefined ? undefined : `${props.id}-help`;
  const errorId = props.error === undefined ? undefined : `${props.id}-error`;
  const describedBy = [errorId, helpId].filter((id) => id !== undefined).join(" ");
  const control: FieldControlProps = {
    id: props.id,
    ...(props.required === true ? { "aria-required": true } : {}),
    ...(props.error === undefined ? {} : { "aria-invalid": true }),
    ...(describedBy === "" ? {} : { "aria-describedby": describedBy }),
  };
  return (
    <div className={`field${props.error === undefined ? "" : " invalid"}${props.className === undefined ? "" : ` ${props.className}`}`}>
      <label htmlFor={props.id} className={props.hideLabel === true ? "sr-only" : undefined}>
        {props.optional === true ? t("common.optional", { label: props.label }) : props.label}
      </label>
      {props.children(control)}
      {props.help === undefined ? null : <p id={helpId} className="field-help muted">{props.help}</p>}
      {props.error === undefined ? null : <p id={errorId} className="field-error error">{props.error}</p>}
    </div>
  );
}
