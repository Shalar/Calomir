/**
 * Purpose: "Your sources" for a widget on Home: the viewer's own sources (their own calendar feeds, say).
 * Responsibilities: List them, each with the pseudonym admins see it under, and an admin's removal with Dismiss;
 *                   remove one; add one (name, kind, address, and the credential its kind takes) where the viewer may,
 *                   warning when a secret would be exposed on the way.
 * Public APIs: OwnSourcesDialog
 * Dependencies: react, react-i18next, ../api/http, ../ui (Dialog, Field, PasswordInput, form-errors),
 *               ../admin/widgets/exposure, ../admin/widgets/widget-admin-types
 * Notes: Drawn by Calomir, never by the widget, so the widget never sees a credential. The server checks every rule:
 *        who may add, which kinds, how many, and that addresses are public unless an admin allowed them.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { deleteJson, getJson, postJson } from "../api/http.js";
import { exposureOf } from "../admin/widgets/exposure.js";
import type { SecretSpec } from "../admin/widgets/widget-admin-types.js";
import { Dialog } from "../ui/Dialog.js";
import { Field } from "../ui/Field.js";
import { formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../ui/form-errors.js";
import { PasswordInput } from "../ui/PasswordInput.js";

interface OwnSource {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly origin: string;
  readonly pseudonym: string;
  readonly removed: boolean;
}

interface View {
  readonly sources: readonly OwnSource[];
  readonly canAdd: boolean;
  readonly max: number;
  readonly kinds: readonly { readonly kind: string; readonly label: string; readonly secret: SecretSpec }[];
}

interface Draft {
  readonly name: string;
  readonly kind: string;
  readonly url: string;
  readonly value: string;
  readonly username: string;
  readonly password: string;
}

const EMPTY: Draft = { name: "", kind: "", url: "", value: "", username: "", password: "" };

export function OwnSourcesDialog(props: { readonly widgetId: string; readonly title: string; readonly onClose: (changed: boolean) => void }): JSX.Element {
  const { t } = useTranslation();
  const [view, setView] = useState<View | undefined>(undefined);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [changed, setChanged] = useState(false);
  const base = `/api/widgets/${encodeURIComponent(props.widgetId)}/sources`;
  const load = useCallback((): void => {
    getJson<View>(base).then((next) => { setView(next); setDraft((current) => (current.kind === "" ? { ...current, kind: next.kinds[0]?.kind ?? "" } : current)); },
      (caught: unknown) => { setErrors(formErrorsFrom(caught, {})); });
  }, [base]);
  useEffect(load, [load]);
  const kind = view?.kinds.find((candidate) => candidate.kind === draft.kind);
  const spec = kind?.secret;
  const active = view?.sources.filter((source) => !source.removed).length ?? 0;
  const formSpec: FormSpec = {
    name: { required: t("widgets.sources.nameRequired") },
    url: { required: t("widgets.sources.addressRequired"), invalid_url: t("widgets.sources.addressFormat"), invalid: t("widgets.sources.notPublic") },
    value: { required: t("widgets.sources.valueRequired"), invalid_url: t("widgets.sources.addressFormat"), invalid: t("widgets.sources.characters") },
    username: { required: t("widgets.sources.usernameRequired"), invalid: t("widgets.sources.characters") },
    password: { required: t("widgets.sources.passwordRequired"), invalid: t("widgets.sources.characters") },
    kind: {},
  };
  const add = async (): Promise<void> => {
    setErrors(NO_ERRORS);
    try {
      await postJson(base, {
        name: draft.name.trim(), kind: draft.kind, url: spec?.type === "address" ? draft.value.trim() : draft.url.trim(),
        ...(spec?.type === "key" || spec?.type === "address" ? { value: draft.value } : {}),
        ...(spec?.type === "login" ? { username: draft.username, password: draft.password } : {}),
      });
      setDraft({ ...EMPTY, kind: draft.kind });
      setChanged(true);
      load();
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, formSpec));
    }
  };
  const remove = (id: string): void => {
    deleteJson(`${base}/${id}`).then(() => { setChanged(true); load(); }, (caught: unknown) => { setErrors(formErrorsFrom(caught, {})); });
  };
  const label = spec === undefined || spec.type === "none" ? "" : spec.label ?? t(`widgets.sources.secretTypes.${spec.type}`);
  const exposure = exposureOf(spec, spec?.type === "address" ? draft.value : draft.url);
  const canAddMore = view !== undefined && view.canAdd && active < view.max && view.kinds.length > 0;

  return (
    <Dialog title={t("widgets.sources.title", { widget: props.title })} error={errors.general} failure={errors === NO_ERRORS ? undefined : errors}
      onCancel={() => { props.onClose(changed); }} onSubmit={() => { void add(); }}
      actions={<>{canAddMore ? <button type="submit">{t("widgets.sources.add")}</button> : null}<button type="button" className="secondary" onClick={() => { props.onClose(changed); }}>{t("widgets.sources.done")}</button></>}>
      <p className="muted">{t("widgets.sources.intro")}</p>
      {view === undefined ? null : view.sources.length === 0 ? <p className="muted">{t("widgets.sources.none")}</p> : (
        <ul className="own-sources">
          {view.sources.map((source) => (
            <li key={source.id} className="row">
              <span>
                <strong>{source.name}</strong> <span className="muted">{view.kinds.find((candidate) => candidate.kind === source.kind)?.label ?? source.kind} · {source.origin}</span>
                <span className="detail-line muted">{source.removed ? t("widgets.sources.removedByAdmin") : t("widgets.sources.adminsSee", { pseudonym: source.pseudonym })}</span>
              </span>
              <button type="button" className="secondary small" onClick={() => { remove(source.id); }}>
                {source.removed ? t("widgets.sources.dismiss") : t("widgets.sources.remove", { name: source.name })}
              </button>
            </li>
          ))}
        </ul>
      )}
      {view !== undefined && !view.canAdd ? <p className="muted">{t("widgets.sources.cantAdd")}</p> : null}
      {view !== undefined && view.canAdd && active >= view.max ? <p className="muted">{t("widgets.sources.full", { max: view.max })}</p> : null}
      {!canAddMore ? null : (
        <fieldset className="choice">
          <legend>{t("widgets.sources.addTitle")}</legend>
          <Field id="own-source-name" label={t("widgets.sources.name")} required error={errors.fields["name"]}>
            {(control) => <input {...control} type="text" maxLength={64} value={draft.name} onChange={(event) => { setDraft({ ...draft, name: event.target.value }); }} />}
          </Field>
          {view.kinds.length > 1 ? (
            <Field id="own-source-kind" label={t("widgets.sources.kind")} error={errors.fields["kind"]}>
              {(control) => <select {...control} value={draft.kind} onChange={(event) => { setDraft({ ...draft, kind: event.target.value }); }}>{view.kinds.map((candidate) => <option key={candidate.kind} value={candidate.kind}>{candidate.label}</option>)}</select>}
            </Field>
          ) : null}
          {spec?.type === "address" ? null : (
            <Field id="own-source-url" label={t("widgets.sources.address")} required error={errors.fields["url"]}>
              {(control) => <input {...control} type="text" inputMode="url" placeholder="https://" value={draft.url} onChange={(event) => { setDraft({ ...draft, url: event.target.value }); }} />}
            </Field>
          )}
          {spec?.type === "key" || spec?.type === "address" ? (
            <Field id="own-source-value" label={label} required help={spec.help} error={errors.fields["value"]}>
              {(control) => <PasswordInput control={control} autoComplete="off" value={draft.value} onChange={(value) => { setDraft({ ...draft, value }); }} />}
            </Field>
          ) : null}
          {spec?.type === "login" ? (
            <>
              <Field id="own-source-username" label={t("widgets.sources.username")} required help={spec.help} error={errors.fields["username"]}>
                {(control) => <input {...control} type="text" autoComplete="off" value={draft.username} onChange={(event) => { setDraft({ ...draft, username: event.target.value }); }} />}
              </Field>
              <Field id="own-source-password" label={t("widgets.sources.password")} required error={errors.fields["password"]}>
                {(control) => <PasswordInput control={control} autoComplete="new-password" value={draft.password} onChange={(password) => { setDraft({ ...draft, password }); }} />}
              </Field>
            </>
          ) : null}
          {exposure.unencrypted ? <p className="warning" role="note">{t("settings.widgetEditor.unencryptedWarning")}</p> : null}
          {exposure.inAddress ? <p className="muted">{t("settings.widgetEditor.inAddressNote")}</p> : null}
        </fieldset>
      )}
    </Dialog>
  );
}
