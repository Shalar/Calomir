/**
 * Purpose: The widget editor's "On Home" section: how much room the widget takes on Home.
 * Responsibilities: Pick its width (automatic: what the widget asks for with these settings; or one column, two, full
 *                   width) and its maximum height (empty: the widget's own, or none), saying what automatic means here.
 * Public APIs: LayoutSettings, LayoutChoice, layoutInput
 * Dependencies: react, react-i18next, ../../ui/Field, ./widget-admin-types
 * Notes: A width is a request: Home caps it at the columns that fit, and phones always show one column. Content
 *        taller than the maximum scrolls inside the widget, or on a phone folds behind "Show more".
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "../../ui/Field.js";
import { widgetWidthOf, type WidgetUi, type WidgetWidth } from "./widget-admin-types.js";

export interface LayoutChoice {
  /** Null: what the widget asks for. */
  readonly width: WidgetWidth | null;
  /** Pixels as typed; empty: the widget's own (or none). */
  readonly maxHeight: string;
}

const WIDTHS: readonly WidgetWidth[] = ["normal", "wide", "full"];

/** The save request's width and maxHeight (null where the widget decides; a typed height is checked by the server). */
export function layoutInput(choice: LayoutChoice): { readonly width: WidgetWidth | null; readonly maxHeight: number | null } {
  const typed = choice.maxHeight.trim();
  return { width: choice.width, maxHeight: typed === "" ? null : Number(typed) };
}

interface Props {
  readonly ui: WidgetUi | undefined;
  /** The settings as edited, for a width chosen by a setting. */
  readonly values: Readonly<Record<string, unknown>>;
  readonly choice: LayoutChoice;
  readonly onChange: (choice: LayoutChoice) => void;
  readonly errors: Readonly<Record<string, string>>;
}

export function LayoutSettings(props: Props): JSX.Element {
  const { t } = useTranslation();
  const asked = widgetWidthOf(props.ui, props.values);
  const own = props.ui?.maxHeight;
  return (
    <fieldset className="choice layout-settings">
      <legend>{t("settings.widgetEditor.layout")}</legend>
      <p className="muted">{t("settings.widgetEditor.layoutHelp")}</p>
      <div className="field-grid">
        <Field id="widget-width" label={t("settings.widgetEditor.width")} error={props.errors["width"]}>
          {(control) => (
            <select {...control} value={props.choice.width ?? ""} onChange={(event) => {
              const picked = WIDTHS.find((width) => width === event.target.value);
              props.onChange({ ...props.choice, width: picked ?? null });
            }}>
              <option value="">{t("settings.widgetEditor.widthAuto", { width: t(`settings.widgetEditor.widths.${asked}`) })}</option>
              {WIDTHS.map((width) => <option key={width} value={width}>{t(`settings.widgetEditor.widths.${width}`)}</option>)}
            </select>
          )}
        </Field>
        <Field id="widget-max-height" label={t("settings.widgetEditor.maxHeight")} optional error={props.errors["maxHeight"]}
          help={own === undefined ? t("settings.widgetEditor.maxHeightNone") : t("settings.widgetEditor.maxHeightOwn", { px: own })}>
          {(control) => <input {...control} type="number" inputMode="numeric" min={120} max={4000} step={10} placeholder={own === undefined ? "" : String(own)}
            value={props.choice.maxHeight} onChange={(event) => { props.onChange({ ...props.choice, maxHeight: event.target.value }); }} />}
        </Field>
      </div>
    </fieldset>
  );
}
