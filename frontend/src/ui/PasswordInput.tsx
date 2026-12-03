/**
 * Purpose: A password field with a show/hide button.
 * Responsibilities: Render the input plus an eye toggle that switches it between hidden and visible text.
 * Public APIs: PasswordInput
 * Dependencies: react, Font Awesome Free CSS (loaded in main.tsx)
 * Notes: The toggle is a real button with aria-pressed, reachable by keyboard. It never submits the form.
 */
import { useTranslation } from "react-i18next";
import { useState, type JSX } from "react";
import type { FieldControlProps } from "./Field.js";

interface PasswordInputProps {
  readonly id?: string;
  readonly label?: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly autoComplete?: string;
  readonly placeholder?: string;
  /** From a Field: its id and ARIA attributes (required, invalid, described by). */
  readonly control?: FieldControlProps;
}

export function PasswordInput(props: PasswordInputProps): JSX.Element {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const toggleLabel = visible ? t("password.hide") : t("password.show");
  return (
    <span className="password-field">
      <input id={props.id} {...props.control} aria-label={props.label} type={visible ? "text" : "password"} autoComplete={props.autoComplete ?? "off"}
        placeholder={props.placeholder} value={props.value} spellCheck={false} autoCapitalize="off"
        onChange={(event) => { props.onChange(event.target.value); }} />
      <button type="button" className="reveal" aria-pressed={visible} aria-label={toggleLabel}
        title={toggleLabel} onClick={() => { setVisible(!visible); }}>
        <i className={`fa-solid ${visible ? "fa-eye-slash" : "fa-eye"}`} aria-hidden="true" />
      </button>
    </span>
  );
}
