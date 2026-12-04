/**
 * Purpose: The widget editor's settings for people's own sources, for widgets whose manifest allows them.
 * Responsibilities: How many each person may add (up to the manifest's maximum), and which internal addresses their
 *                   sources may use (anything else must be a public address).
 * Public APIs: OwnSourceSettings, OwnSourceLimits
 * Dependencies: react, react-i18next, ../../ui/Field
 * Notes: Who may add them is the Access tab's "Can add own sources" column. Lowering the maximum or removing an
 *        allowed address doesn't delete anyone's sources; sources on an address no longer allowed stop working.
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Field } from "../../ui/Field.js";

export interface OwnSourceLimits {
  readonly max: number;
  /** One origin per line, as typed. */
  readonly origins: string;
}

interface Props {
  readonly kinds: string;
  readonly manifestMax: number;
  readonly limits: OwnSourceLimits;
  readonly onChange: (limits: OwnSourceLimits) => void;
  readonly errors: Readonly<Record<string, string>>;
}

export function OwnSourceSettings(props: Props): JSX.Element {
  const { t } = useTranslation();
  return (
    <fieldset className="choice own-source-settings">
      <legend>{t("settings.widgetEditor.ownSources")}</legend>
      <p className="muted">{t("settings.widgetEditor.ownSourcesHelp", { kinds: props.kinds })}</p>
      <Field id="own-sources-max" label={t("settings.widgetEditor.ownSourcesMax", { max: props.manifestMax })} error={props.errors["personalMax"]}>
        {(control) => <input {...control} type="number" min={0} max={props.manifestMax} step={1} value={props.limits.max}
          onChange={(event) => { props.onChange({ ...props.limits, max: Math.max(0, Math.min(props.manifestMax, Math.round(Number(event.target.value)))) }); }} />}
      </Field>
      <Field id="own-sources-origins" label={t("settings.widgetEditor.ownSourcesOrigins")} optional help={t("settings.widgetEditor.ownSourcesOriginsHelp")}
        error={Object.entries(props.errors).find(([path]) => path.startsWith("personalOrigins"))?.[1]}>
        {(control) => <textarea {...control} rows={2} spellCheck={false} placeholder="https://nextcloud.lan" value={props.limits.origins}
          onChange={(event) => { props.onChange({ ...props.limits, origins: event.target.value }); }} />}
      </Field>
    </fieldset>
  );
}
