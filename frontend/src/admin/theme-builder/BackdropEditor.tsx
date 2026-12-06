/**
 * Purpose: The theme builder's backdrop and icon editors for the mode being edited.
 * Responsibilities: Choose a plain background or a gradient (shape, angle, 2 to 16 stops, each one of the theme's
 *                   colours or its own), a backdrop image, its layout and focal point, a backdrop for phones, and
 *                   the theme icon; images are shared by
 *                   every mode or the mode's own, with a thumbnail, and are checked for type and size on choosing.
 * Public APIs: BackdropEditor, IconEditor
 * Dependencies: react, react-i18next, ../../ui/Field, ./builder-model, ./builder-tokens, ./builder-bundle,
 *               ./BuilderFields, src/themes/builder-values
 * Notes: Writes token values through onValue and image files through onImage; the builder decides what goes into
 *        the theme. Stops that name a colour are written as aliases ("{color.accent}"), so they follow that colour.
 */
import { useEffect, useId, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { BuilderGradientStop, BuilderImageFile, BuilderValue } from "../../../../src/themes/builder-values.js";
import { Field } from "../../ui/Field.js";
import { imageProblem, IMAGE_TYPES, type BuilderImages, type ImageSlot } from "./builder-bundle.js";
import { asText, isPlainGradient, ONE_LOOK, plainGradient, type BuilderTheme } from "./builder-model.js";
import { BUILDER_TOKENS, type BuilderToken } from "./builder-tokens.js";
import { TokenField } from "./BuilderFields.js";

interface EditorProps {
  readonly theme: BuilderTheme;
  readonly mode: string;
  readonly images: BuilderImages;
  readonly errors: Readonly<Record<string, string>>;
  readonly onValue: (path: string, value: BuilderValue) => void;
  readonly onImage: (file: BuilderImageFile, blob: Blob | undefined) => void;
}

const COLOR_TOKENS = BUILDER_TOKENS.filter((token) => token.kind === "color").map((token) => token.path);
const tokenOf = (path: string): BuilderToken | undefined => BUILDER_TOKENS.find((token) => token.path === path);

function Thumbnail(props: { readonly blob: Blob; readonly label: string }): JSX.Element {
  const [url, setUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    const created = URL.createObjectURL(props.blob);
    setUrl(created);
    return (): void => { URL.revokeObjectURL(created); };
  }, [props.blob]);
  return url === undefined ? <span /> : <img className="builder-thumbnail" src={url} alt={props.label} />;
}

function GradientStops(props: { readonly stops: readonly BuilderGradientStop[]; readonly values: Readonly<Record<string, BuilderValue>>; readonly onChange: (stops: readonly BuilderGradientStop[]) => void }): JSX.Element {
  const { t } = useTranslation();
  const label = (path: string): string => t(`settings.themes.builder.tokens.${path}`, { defaultValue: path });
  const change = (index: number, stop: BuilderGradientStop): void => { props.onChange(props.stops.map((candidate, at) => (at === index ? stop : candidate))); };
  const colorOf = (stop: BuilderGradientStop): string => (stop.color.startsWith("{") ? asText(props.values[stop.color.slice(1, -1)]).slice(0, 7) : stop.color.slice(0, 7));
  const css = `linear-gradient(90deg, ${props.stops.map((stop) => `${colorOf(stop)} ${String(Math.round(stop.position * 100))}%`).join(", ")})`;
  return (
    <div className="builder-stops">
      <div className="builder-strip" style={{ backgroundImage: css }} aria-hidden="true" />
      {props.stops.map((stop, index) => {
        const named = stop.color.startsWith("{") ? stop.color.slice(1, -1) : "";
        return (
          <div key={index} className="builder-stop" role="group" aria-label={t("settings.themes.builder.stop", { number: index + 1 })}>
            <select aria-label={t("settings.themes.builder.stopColor", { number: index + 1 })} value={named} onChange={(event) => { change(index, { ...stop, color: event.target.value === "" ? colorOf(stop) : `{${event.target.value}}` }); }}>
              <option value="">{t("settings.themes.builder.ownColor")}</option>
              {COLOR_TOKENS.map((path) => <option key={path} value={path}>{label(path)}</option>)}
            </select>
            {named === "" ? <input type="color" aria-label={t("settings.themes.builder.stopOwnColor", { number: index + 1 })} value={colorOf(stop)} onChange={(event) => { change(index, { ...stop, color: event.target.value }); }} /> : null}
            <input type="range" min={0} max={100} aria-label={t("settings.themes.builder.stopPosition", { number: index + 1 })} value={Math.round(stop.position * 100)}
              onChange={(event) => { change(index, { ...stop, position: Number(event.target.value) / 100 }); }} />
            <span className="muted" aria-hidden="true">{t("settings.themes.builder.percent", { value: Math.round(stop.position * 100) })}</span>
            <button type="button" className="link" disabled={props.stops.length <= 2} aria-label={t("settings.themes.builder.removeStop", { number: index + 1 })}
              onClick={() => { props.onChange(props.stops.filter((_, at) => at !== index)); }}><i className="fa-solid fa-xmark" aria-hidden="true" /></button>
          </div>
        );
      })}
      <button type="button" className="secondary" disabled={props.stops.length >= 16}
        onClick={() => { const last = props.stops[props.stops.length - 1]; props.onChange([...props.stops, { color: last?.color ?? "{color.accent}", position: 1 }]); }}>
        {t("settings.themes.builder.addStop")}
      </button>
    </div>
  );
}

/** The image token's choice (none, shared, this mode's own), a file chooser and a thumbnail. */
function ImageChooser(props: EditorProps & { readonly slot: ImageSlot; readonly path: string; readonly help?: string }): JSX.Element {
  const { t } = useTranslation();
  const id = `image-${useId().replace(/:/g, "")}`;
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const value = asText(props.theme.values[props.mode]?.[props.path]);
  const own = props.mode === ONE_LOOK ? undefined : (`${props.slot}-${props.mode}` as BuilderImageFile);
  const choice = value === "none" || value === "" ? "none" : value === props.slot ? "shared" : "own";
  const file: BuilderImageFile | undefined = choice === "shared" ? props.slot : choice === "own" ? own : undefined;
  const image = file === undefined ? undefined : props.images[file];
  const missing = file !== undefined && image === undefined ? t("settings.themes.builder.chooseFile") : undefined;
  const choose = (next: string): void => { props.onValue(props.path, next === "none" ? "none" : next === "shared" ? props.slot : own ?? props.slot); };
  return (
    <Field id={id} label={t(`settings.themes.builder.tokens.${props.path}`, { defaultValue: props.path })} error={problem ?? missing ?? props.errors[props.path]} className="builder-field builder-image"
      {...(props.help === undefined ? {} : { help: props.help })}>
      {(control) => (
        <span className="builder-image-controls">
          <select {...control} value={choice} onChange={(event) => { setProblem(undefined); choose(event.target.value); }}>
            <option value="none">{t("settings.themes.builder.choices.none")}</option>
            <option value="shared">{t(props.mode === ONE_LOOK ? "settings.themes.builder.imageChosen" : "settings.themes.builder.imageShared")}</option>
            {own === undefined ? null : <option value="own">{t("settings.themes.builder.imageOwn", { mode: t(`settings.branding.modes.${props.mode === "light" ? "light" : "dark"}`) })}</option>}
          </select>
          {file === undefined ? null : (
            <>
              {image === undefined ? null : <Thumbnail blob={image.blob} label={t("settings.themes.builder.thumbnail")} />}
              <label className="button secondary">
                {image === undefined ? t("settings.themes.builder.chooseImage") : t("settings.themes.builder.replaceImage")}
                <input type="file" className="sr-only" accept={Object.keys(IMAGE_TYPES[props.slot]).join(",")}
                  onChange={(event) => {
                    const chosen = event.target.files?.[0];
                    event.target.value = "";
                    if (chosen === undefined) {
                      return;
                    }
                    const why = imageProblem(file, chosen);
                    setProblem(why === undefined ? undefined : t(why === "type" ? `settings.themes.builder.badType.${props.slot}` : "settings.themes.builder.tooBig"));
                    if (why === undefined) {
                      props.onImage(file, chosen);
                    }
                  }} />
              </label>
            </>
          )}
        </span>
      )}
    </Field>
  );
}

export function BackdropEditor(props: EditorProps): JSX.Element {
  const { t } = useTranslation();
  const values = props.theme.values[props.mode] ?? {};
  const stops = (values["backdrop.gradient"] ?? []) as readonly BuilderGradientStop[];
  const plain = isPlainGradient(stops, values["color.background"]);
  const field = (path: string): JSX.Element | null => {
    const token = tokenOf(path);
    return token === undefined ? null : <TokenField token={token} value={values[path]} error={props.errors[path]} onChange={(value) => { props.onValue(path, value); }} />;
  };
  return (
    <div className="card builder-group builder-backdrop">
      <h2>{t("settings.themes.builder.groups.backdrop")}</h2>
      <fieldset className="builder-wide">
        <legend>{t("settings.themes.builder.background")}</legend>
        <label className="inline"><input type="radio" name={`background-${props.mode}`} checked={plain} onChange={() => { props.onValue("backdrop.gradient", plainGradient()); }} /> {t("settings.themes.builder.plain")}</label>
        <label className="inline"><input type="radio" name={`background-${props.mode}`} checked={!plain}
          onChange={() => { props.onValue("backdrop.gradient", [{ color: "{color.background}", position: 0 }, { color: "{color.surface-raised}", position: 1 }]); }} /> {t("settings.themes.builder.gradient")}</label>
      </fieldset>
      {plain ? null : (
        <>
          {field("backdrop.gradient-shape")}
          {asText(values["backdrop.gradient-shape"]) === "radial" ? null : field("backdrop.gradient-angle")}
          <div className="builder-wide">
            <GradientStops stops={stops} values={values} onChange={(next) => { props.onValue("backdrop.gradient", next); }} />
            {props.errors["backdrop.gradient"] === undefined ? null : <p className="field-error error">{props.errors["backdrop.gradient"]}</p>}
          </div>
        </>
      )}
      <ImageChooser {...props} slot="backdrop" path="backdrop.image" />
      {asText(values["backdrop.image"]) === "none" ? null : field("backdrop.layout")}
      {asText(values["backdrop.image"]) !== "none" && asText(values["backdrop.layout"]) === "tile" ? field("backdrop.tile-size") : null}
      {asText(values["backdrop.image"]) !== "none" && asText(values["backdrop.layout"]) !== "tile" ? field("backdrop.focus") : null}
      {asText(values["backdrop.image"]) === "none" ? null : <ImageChooser {...props} slot="backdrop-narrow" path="backdrop.narrow-image" help={t("settings.themes.builder.narrowHelp")} />}
    </div>
  );
}

export function IconEditor(props: EditorProps): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="card builder-group">
      <h2>{t("settings.themes.builder.groups.icon")}</h2>
      <p className="muted builder-wide">{t("settings.themes.builder.iconHelp")}</p>
      <ImageChooser {...props} slot="icon" path="brand.icon" />
    </div>
  );
}
