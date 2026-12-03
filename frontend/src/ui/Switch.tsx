/**
 * Purpose: An on/off switch for settings that apply at once (no Save button).
 * Responsibilities: Render a button with role="switch" and aria-checked, named by its label; reachable by keyboard
 *                   (Space and Enter, as for any button); disabled while a change is being saved.
 * Public APIs: Switch
 * Dependencies: react
 * Notes: The visible track and thumb are decorative; the accessible name comes from `label`.
 */
import type { JSX } from "react";

interface SwitchProps {
  readonly checked: boolean;
  /** The accessible name, e.g. "Show Plex". */
  readonly label: string;
  readonly onChange: (checked: boolean) => void;
  readonly disabled?: boolean;
}

export function Switch(props: SwitchProps): JSX.Element {
  return (
    <button type="button" role="switch" className="switch" aria-checked={props.checked} aria-label={props.label}
      disabled={props.disabled === true} onClick={() => { props.onChange(!props.checked); }}>
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  );
}
