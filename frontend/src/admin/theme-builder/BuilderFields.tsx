/**
 * Purpose: The theme builder's editors for one token: colour, size, shadow, choice and angle.
 * Responsibilities: Show the token's value for the current mode with a label, its problem (if any) next to it, and
 *                   report a new value; colours get a picker and an opacity slider.
 * Public APIs: TokenField
 * Dependencies: react, react-i18next, ../../ui/Field, ./builder-model, ./builder-tokens, src/themes/builder-values
 * Notes: Values use the builder's format (hex colours, { value, unit } sizes). Gradients and images have their own
 *        editors (ThemeBuilderBackdrop).
 */
import { useId, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { BuilderDimension, BuilderShadowLayer, BuilderValue } from "../../../../src/themes/builder-values.js";
import { Field } from "../../ui/Field.js";
import { asText, joinHex, splitHex } from "./builder-model.js";
import type { BuilderToken } from "./builder-tokens.js";

const UNITS: readonly BuilderDimension["unit"][] = ["px", "rem", "em"];

function ColorInputs(props: { readonly id: string; readonly label: string; readonly value: string; readonly onChange: (value: string) => void; readonly describedBy?: string }): JSX.Element {
  const { t } = useTranslation();
  const { rgb, alpha } = splitHex(props.value);
  return (
    <span className="builder-color">
      <input id={props.id} type="color" value={rgb} aria-describedby={props.describedBy} onChange={(event) => { props.onChange(joinHex(event.target.value, alpha)); }} />
      <code>{props.value}</code>
      <label className="builder-opacity">
        <span className="sr-only">{t("settings.themes.builder.opacityOf", { label: props.label })}</span>
        <input type="range" min={0} max={100} value={Math.round(alpha * 100)} onChange={(event) => { props.onChange(joinHex(rgb, Number(event.target.value) / 100)); }} />
        <span aria-hidden="true">{t("settings.themes.builder.percent", { value: Math.round(alpha * 100) })}</span>
      </label>
    </span>
  );
}

function DimensionInputs(props: { readonly id: string; readonly label: string; readonly value: BuilderDimension; readonly onChange: (value: BuilderDimension) => void; readonly describedBy?: string }): JSX.Element {
  const { t } = useTranslation();
  return (
    <span className="builder-dimension">
      <input id={props.id} type="number" step="any" min={-1000} max={1000} value={props.value.value} aria-describedby={props.describedBy}
        onChange={(event) => { const number = Number(event.target.value); if (Number.isFinite(number)) { props.onChange({ ...props.value, value: number }); } }} />
      <select aria-label={t("settings.themes.builder.unitOf", { label: props.label })} value={props.value.unit} onChange={(event) => { props.onChange({ ...props.value, unit: UNITS.find((unit) => unit === event.target.value) ?? "px" }); }}>
        {UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
      </select>
    </span>
  );
}

function ShadowInputs(props: { readonly id: string; readonly label: string; readonly value: readonly BuilderShadowLayer[]; readonly onChange: (value: readonly BuilderShadowLayer[]) => void }): JSX.Element {
  const { t } = useTranslation();
  const layer = props.value[0];
  if (layer === undefined) {
    return <span className="muted">{t("settings.themes.builder.noShadow")}</span>;
  }
  const change = (next: BuilderShadowLayer): void => { props.onChange([next, ...props.value.slice(1)]); };
  const parts = ["offsetX", "offsetY", "blur", "spread"] as const;
  return (
    <span className="builder-shadow">
      <ColorInputs id={props.id} label={props.label} value={layer.color} onChange={(color) => { change({ ...layer, color }); }} />
      {parts.map((part) => (
        <label key={part} className="builder-shadow-part">
          <span>{t(`settings.themes.builder.shadow.${part}`)}</span>
          <DimensionInputs id={`${props.id}-${part}`} label={t(`settings.themes.builder.shadow.${part}`)} value={layer[part]} onChange={(value) => { change({ ...layer, [part]: value }); }} />
        </label>
      ))}
      {props.value.length > 1 ? <span className="muted">{t("settings.themes.builder.moreLayers", { count: props.value.length - 1 })}</span> : null}
    </span>
  );
}

/** One token's editor for the current mode. */
export function TokenField(props: { readonly token: BuilderToken; readonly value: BuilderValue | undefined; readonly error?: string | undefined; readonly onChange: (value: BuilderValue) => void }): JSX.Element | null {
  const { t } = useTranslation();
  const id = `token-${useId().replace(/:/g, "")}`;
  const { token, value } = props;
  const label = t(`settings.themes.builder.tokens.${token.path}`, { defaultValue: token.path });
  if (value === undefined) {
    return null;
  }
  return (
    <Field id={id} label={label} error={props.error} className="builder-field">
      {(control) => {
        switch (token.kind) {
          case "color":
            return <ColorInputs id={control.id} label={label} value={asText(value)} onChange={props.onChange} {...(control["aria-describedby"] === undefined ? {} : { describedBy: control["aria-describedby"] })} />;
          case "dimension":
            return <DimensionInputs id={control.id} label={label} value={value as BuilderDimension} onChange={props.onChange} {...(control["aria-describedby"] === undefined ? {} : { describedBy: control["aria-describedby"] })} />;
          case "shadow":
            return <ShadowInputs id={control.id} label={label} value={value as readonly BuilderShadowLayer[]} onChange={props.onChange} />;
          case "angle":
            return (
              <span className="builder-angle">
                <input {...control} type="range" min={0} max={360} value={Number(value)} onChange={(event) => { props.onChange(Number(event.target.value)); }} />
                <span aria-hidden="true">{t("settings.themes.builder.degrees", { value: Number(value) })}</span>
              </span>
            );
          case "choice":
          case "image":
            return (
              <select {...control} value={asText(value)} onChange={(event) => { props.onChange(event.target.value); }}>
                {(token.choices ?? []).map((choice) => <option key={choice} value={choice}>{t(`settings.themes.builder.choices.${choice}`, { defaultValue: choice })}</option>)}
              </select>
            );
          case "position": {
            // "x% y%": where the backdrop stays in view when a screen crops it.
            const [x = 50, y = 50] = asText(value).split(" ").map((part) => Number.parseFloat(part));
            const axis = (which: "x" | "y", current: number): JSX.Element => (
              <label className="builder-position-axis">
                <span>{t(`settings.themes.builder.position.${which}`)}</span>
                <input type="range" min={0} max={100} value={current} aria-label={t(`settings.themes.builder.position.${which}Label`, { token: label })}
                  onChange={(event) => { props.onChange(which === "x" ? `${event.target.value}% ${String(y)}%` : `${String(x)}% ${event.target.value}%`); }} />
                <span aria-hidden="true">{t("settings.themes.builder.percent", { value: current })}</span>
              </label>
            );
            return <span className="builder-position" id={control.id}>{axis("x", x)}{axis("y", y)}</span>;
          }
          case "gradient":
            return null;
        }
      }}
    </Field>
  );
}
