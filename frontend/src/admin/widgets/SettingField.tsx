/**
 * Purpose: One of a widget's own settings (what its manifest declares, other than its services), as a form field.
 * Responsibilities: Show a number, a switch, a line of text or a choice with its label, value (or the manifest's
 *                   default) and error, and report changes.
 * Public APIs: SettingField
 * Dependencies: react, ../../ui/Field, ./widget-admin-types
 * Notes: Used by the widget editor and by the Options step of adding a widget. Services have their own editors.
 */
import type { JSX } from "react";
import { Field } from "../../ui/Field.js";
import type { SettingField as SettingSpec } from "./widget-admin-types.js";

interface Props {
  readonly field: Exclude<SettingSpec, { readonly type: "services" }>;
  readonly value: string | number | boolean | undefined;
  readonly error: string | undefined;
  readonly onChange: (next: string | number | boolean) => void;
}

export function SettingField(props: Props): JSX.Element {
  const { field, value, error } = props;
  const id = `widget-setting-${field.key}`;
  switch (field.type) {
    case "number":
      return <Field id={id} label={field.label} error={error}>{(control) => <input {...control} type="number" min={field.min} max={field.max} value={Number(value ?? field.default)} onChange={(event) => { props.onChange(Number(event.target.value)); }} />}</Field>;
    case "boolean":
      return <label className="inline"><input type="checkbox" checked={value === true} onChange={(event) => { props.onChange(event.target.checked); }} /> {field.label}</label>;
    case "text":
      return <Field id={id} label={field.label} optional error={error}>{(control) => <input {...control} type="text" maxLength={field.maxLength} value={String(value ?? "")} onChange={(event) => { props.onChange(event.target.value); }} />}</Field>;
    case "enum":
      return <Field id={id} label={field.label} error={error}>{(control) => <select {...control} value={String(value ?? field.default)} onChange={(event) => { props.onChange(event.target.value); }}>{field.options.map((option) => <option key={option} value={option}>{option.charAt(0).toUpperCase() + option.slice(1)}</option>)}</select>}</Field>;
  }
}
