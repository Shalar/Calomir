/**
 * Purpose: Adding a widget to Home, one question per step: which widget, where its data comes from, its options, who
 *          sees it and, for widgets with data filters, what each group sees.
 * Responsibilities: Walk the steps a widget has (add-widget-steps), keeping everything typed when going back; check each
 *                   step before the next (the services are tested, every one, before Options); create the widget after
 *                   Who sees it, so its data filters can list the services' tags; save the filters (and anyone added to
 *                   them as a viewer); say where it is. Server refusals open the step and field they're about.
 * Public APIs: AddWidgetWizard
 * Dependencies: react, react-i18next, react-router, ../../api/http, ../use-resource, ../../ui (Dialog, form-errors),
 *               ./add-widget-steps, ./WidgetCatalogStep, ./ServiceConnect, ./SettingField, ./LayoutSettings,
 *               ./StorageSettings, ./SharedStorageSettings, ./OwnSourceSettings, ./WidgetAccessTable,
 *               ./ScopeRulesTable, ./widget-editor-draft, ./widget-admin-types
 * Notes: Editing a widget stays in WidgetEditor. Nothing is created before Who sees it; a secret saved on the way stays
 *        saved (any widget for that service can use it). Needs widgets.manage, like the page it opens from.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { errorText, getJson, postJson, putJson } from "../../api/http.js";
import type { GroupName, PersonName } from "../../app/types.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import type { AvailablePackage } from "../repositories/RepositoryPackages.js";
import { useResource } from "../use-resource.js";
import { addressOf, catalogOf, stepOfPath, stepsFor, type AddStep } from "./add-widget-steps.js";
import { LayoutSettings } from "./LayoutSettings.js";
import { OwnSourceSettings } from "./OwnSourceSettings.js";
import { ScopeRulesTable, type ScopeRule } from "./ScopeRulesTable.js";
import { ServiceConnect } from "./ServiceConnect.js";
import { SettingField } from "./SettingField.js";
import { SharedStorageSettings } from "./SharedStorageSettings.js";
import { StorageSettings } from "./StorageSettings.js";
import { WidgetAccessTable } from "./WidgetAccessTable.js";
import { WidgetCatalogStep } from "./WidgetCatalogStep.js";
import { accessInput, canChangeData, draftFor, groupsThatSee, limitsInput, missingFields, perUserOf, type Draft } from "./widget-editor-draft.js";
import type { AdminWidget, PackageView, SecretChoice, ServiceEntry } from "./widget-admin-types.js";

interface Props {
  readonly packages: readonly PackageView[];
  readonly groups: readonly GroupName[];
  readonly people: readonly PersonName[];
  readonly secrets: readonly SecretChoice[];
  readonly canCreateSecrets: boolean;
  /** May install and approve packages (widgets.manage): only then does the first step offer more than ready widgets. */
  readonly canInstall: boolean;
  /** Reloads the page's packages, widgets and secrets. */
  readonly onChanged: () => Promise<void>;
  readonly onClose: () => void;
}

const EMPTY: Draft = draftFor(undefined, undefined);

/** A record without one key (a service's old test result, once it changes). */
function withoutKey(record: Readonly<Record<string, string>>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

export function AddWidgetWizard(props: Props): JSX.Element {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const offers = useResource(useCallback(() => (props.canInstall ? getJson<AvailablePackage[]>("/api/admin/repositories/widgets") : Promise.resolve([])), [props.canInstall]));
  const starters = props.groups.filter((group) => group.key === "administrators").map((group) => group.id);
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [step, setStep] = useState<AddStep>("choose");
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [tests, setTests] = useState<Readonly<Record<string, string>>>({});
  const [madeSecrets, setMadeSecrets] = useState<readonly SecretChoice[]>([]);
  const [widget, setWidget] = useState<AdminWidget | undefined>(undefined);
  const [rules, setRules] = useState<readonly ScopeRule[]>([]);
  const [busy, setBusy] = useState(false);
  const pkg = props.packages.find((candidate) => candidate.manifest.id === chosen);
  const manifest = pkg?.manifest;
  const steps = stepsFor(manifest);
  const fields = manifest?.settings ?? [];
  const servicesField = fields.find((field) => field.type === "services");
  const secrets = [...props.secrets, ...madeSecrets.filter((made) => !props.secrets.some((secret) => secret.id === made.id))];
  const writes = canChangeData(manifest);
  /** The chosen widget, once its draft is ready to fill in. */
  const setup = manifest?.id === draft.type ? manifest : undefined;

  // A widget chosen (perhaps just approved, before the page's list caught up) starts its draft once it's listed.
  useEffect(() => {
    if (pkg === undefined || draft.type === pkg.manifest.id) {
      return;
    }
    const start = draftFor(undefined, pkg, starters);
    const field = pkg.manifest.settings.find((candidate) => candidate.type === "services");
    const kind = field?.type === "services" ? field.kinds[0] : undefined;
    // The services the widget needs (at least one) are there to fill in, named after their kind.
    const count = field?.type === "services" ? Math.max(field.min, 1) : 0;
    const services: ServiceEntry[] = kind === undefined ? [] : Array.from({ length: count }, () => ({ id: crypto.randomUUID(), name: pkg.manifest.services[kind]?.label ?? kind, kind, url: "", secretId: "" }));
    setDraft({ ...start, services });
    setStep(stepsFor(pkg.manifest)[1] ?? "options");
  }, [pkg, draft.type]);
  // Each step starts at its heading, for keyboards and screen readers.
  useEffect(() => { document.getElementById("add-widget-step")?.focus(); }, [step]);

  const servicePath = (index: number, key: string): string => `settings.${servicesField?.key ?? ""}.${String(index)}.${key}`;
  const spec: FormSpec = {
    title: { required: t("settings.widgetEditor.titleRequired") },
    storagePerUser: { too_big: t("settings.widgetEditor.storageTooBig"), invalid: t("settings.widgetEditor.storageTooBig") },
    storageTotal: { too_big: t("settings.widgetEditor.storageTooBig"), invalid: t("settings.widgetEditor.storageTooBig") },
    width: {},
    maxHeight: { too_small: t("settings.widgetEditor.maxHeightRange"), too_big: t("settings.widgetEditor.maxHeightRange"), invalid: t("settings.widgetEditor.maxHeightRange") },
    ...Object.fromEntries(fields.filter((field) => field.type !== "services").map((field) => [`settings.${field.key}`, {}])),
    ...(servicesField === undefined ? {} : {
      [`settings.${servicesField.key}.*.name`]: { required: t("settings.widgetEditor.serviceNameRequired") },
      [`settings.${servicesField.key}.*.kind`]: {},
      [`settings.${servicesField.key}.*.url`]: { required: t("settings.widgetEditor.addressRequired"), invalid_url: t("settings.widgetEditor.addressFormat"), invalid: t("settings.widgetEditor.addressParts") },
      [`settings.${servicesField.key}.*.secretId`]: { required: t("settings.addWidget.secretRequired") },
      [`settings.${servicesField.key}.*.choice`]: { required: t("settings.widgetEditor.choiceRequired"), invalid: t("settings.widgetEditor.choiceRequired") },
    }),
  };
  const fail = (next: FormErrors): void => {
    setErrors(next);
    if (next.first !== undefined && widget === undefined) {
      setStep(stepOfPath(next.first, servicesField?.key));
    }
  };
  /** The services as saved: a key's or login's address as its secret lists it; one people sign in to has no secret. */
  const services = (): (Omit<ServiceEntry, "secretId"> & { readonly secretId?: string })[] => draft.services.map((entry) => {
    const kind = manifest?.services[entry.kind];
    if (kind?.userSignIn === true) {
      return { id: entry.id, name: entry.name.trim(), kind: entry.kind, url: entry.url.trim().replace(/\/+$/, "") };
    }
    return { ...entry, name: entry.name.trim(), url: kind?.secret.type === "template" ? entry.url : addressOf(entry.url) ?? entry.url.trim() };
  });
  const settings = (): Record<string, unknown> => ({ ...draft.values, ...(servicesField === undefined ? {} : { [servicesField.key]: services() }) });
  const go = (direction: 1 | -1): void => {
    setErrors(NO_ERRORS);
    setStep(steps[steps.indexOf(step) + direction] ?? step);
  };

  /** Connect: every service filled in, then each one tested; on only when all work. */
  const connect = async (): Promise<void> => {
    const missing = missingFields({ ...draft, title: "x" }, servicesField?.key, manifest);
    if (missing.length > 0) {
      fail(formErrors(missing, spec));
      return;
    }
    if (servicesField?.type === "services" && draft.services.length < servicesField.min) {
      setErrors({ ...NO_ERRORS, general: t("settings.addWidget.needsServices", { count: servicesField.min }) });
      return;
    }
    let working = true;
    for (const entry of services()) {
      setTests((current) => ({ ...current, [entry.id]: t("settings.widgetEditor.testing") }));
      try {
        await postJson("/api/admin/widgets/service-test", { type: draft.type, kind: entry.kind, url: entry.url, ...(entry.secretId === "" || entry.secretId === undefined ? {} : { secretId: entry.secretId }), ...(entry.choice === undefined ? {} : { choice: entry.choice }) });
        setTests((current) => ({ ...current, [entry.id]: t("settings.widgetEditor.works") }));
      } catch (caught: unknown) {
        working = false;
        setTests((current) => ({ ...current, [entry.id]: errorText(caught) }));
      }
    }
    if (working) {
      go(1);
    } else {
      setErrors({ ...NO_ERRORS, general: t("settings.addWidget.servicesFailed") });
    }
  };
  const create = async (): Promise<void> => {
    try {
      const made = await postJson<{ id: string }>("/api/admin/widgets", { type: draft.type, title: draft.title.trim(), enabled: true, settings: settings(), ...accessInput(draft, props.groups, writes), ...limitsInput(draft) });
      const saved = (await getJson<AdminWidget[]>("/api/admin/widgets")).find((candidate) => candidate.id === made.id);
      setWidget(saved);
      void props.onChanged();
      go(1);
    } catch (caught: unknown) {
      fail(formErrorsFrom(caught, spec));
    }
  };
  /** What each group sees: the rules, after letting anyone added to them see the widget. */
  const saveFilters = async (): Promise<void> => {
    if (widget === undefined) {
      return;
    }
    try {
      const seeing = new Set([...groupsThatSee(props.groups, draft.allowGroups).map((group) => group.id), ...draft.allowUsers]);
      await putJson(`/api/admin/widgets/${widget.id}`, { version: widget.version, ...accessInput(draft, props.groups, writes) });
      await putJson(`/api/admin/widgets/${widget.id}/scope-rules`, { rules: rules.filter((rule) => seeing.has(rule.groupId ?? rule.userId)) });
      void props.onChanged();
      go(1);
    } catch (caught: unknown) {
      setErrors(formErrorsFrom(caught, spec));
    }
  };
  /** Options: only the title is required; the rest have defaults. */
  const options = (): Promise<void> => {
    if (draft.title.trim() === "") {
      fail(formErrors([{ path: "title", code: "required" }], spec));
    } else {
      go(1);
    }
    return Promise.resolve();
  };
  const next = (): void => {
    const work = step === "connect" ? connect : step === "options" ? options : step === "access" ? create : step === "filters" ? saveFilters : undefined;
    if (busy || work === undefined) {
      return;
    }
    setBusy(true);
    void work().finally(() => { setBusy(false); });
  };
  const restart = (): void => {
    setChosen(undefined); setDraft(EMPTY); setStep("choose"); setErrors(NO_ERRORS); setTests({}); setWidget(undefined); setRules([]);
  };

  const seers = [...groupsThatSee(props.groups, draft.allowGroups).map((group) => group.name), ...props.people.filter((person) => draft.allowUsers.includes(person.id)).map((person) => person.displayName)];
  const position = steps.indexOf(step);
  const stepName = (key: AddStep): string => t(`settings.addWidget.steps.${key}`);
  const created = widget !== undefined;
  const actions = step === "done" ? (
    <>
      <button type="submit">{t("settings.addWidget.close")}</button>
      <button type="button" className="secondary" onClick={() => { props.onClose(); void navigate("/"); }}>{t("settings.addWidget.openHome")}</button>
      <button type="button" className="secondary" onClick={restart}>{t("settings.addWidget.addAnother")}</button>
    </>
  ) : step === "filters" ? (
    <>
      <button type="submit" disabled={busy}>{t("settings.addWidget.finish")}</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => { go(1); }}>{t("settings.addWidget.skip")}</button>
    </>
  ) : (
    <>
      {step === "choose" ? null : <button type="submit" disabled={busy}>{step === "access" ? t("settings.addWidget.add") : t("settings.addWidget.next")}</button>}
      {step === "choose" || created ? null : <button type="button" className="secondary" disabled={busy} onClick={() => { go(-1); if (steps[position - 1] === "choose") { restart(); } }}>{t("settings.addWidget.back")}</button>}
      <button type="button" className="secondary" onClick={props.onClose}>{t("common.cancel")}</button>
    </>
  );

  return (
    <Dialog title={t("settings.addWidget.title")} className="widget-dialog add-widget" error={errors.general} failure={errors === NO_ERRORS ? undefined : errors}
      onCancel={props.onClose} onSubmit={() => { if (step === "done") { props.onClose(); } else { next(); } }} actions={actions}>
      <ol className="wizard-steps" aria-label={t("settings.addWidget.stepsLabel")}>
        {steps.map((key, index) => <li key={key} aria-current={key === step ? "step" : undefined} className={index < position ? "done" : undefined}>{stepName(key)}</li>)}
      </ol>
      {/* How many steps there are depends on the widget, so the count shows once one is chosen. */}
      <h3 id="add-widget-step" tabIndex={-1}>{manifest === undefined ? t("settings.addWidget.stepFirst", { name: stepName(step) }) : t("settings.addWidget.stepOf", { step: position + 1, count: steps.length, name: stepName(step) })}</h3>
      <section hidden={step !== "choose"}>
        <WidgetCatalogStep entries={catalogOf(props.packages, offers.data ?? [], props.canInstall)} offersError={offers.error} canInstall={props.canInstall}
          onPackagesChanged={async () => { await props.onChanged(); await offers.reload(); }}
          onChosen={(id) => { setChosen(id); setDraft(EMPTY); }} />
      </section>
      {setup === undefined ? null : (
        <>
          {servicesField?.type !== "services" ? null : (
            <section hidden={step !== "connect"}>
              <p className="muted">{t("settings.addWidget.connectHelp")}</p>
              <fieldset className="choice service-entries">
                <legend>{servicesField.label}</legend>
                {draft.services.map((entry, index) => (
                  <ServiceConnect key={entry.id} entry={entry} position={index + 1} kinds={servicesField.kinds} manifest={setup} secrets={secrets}
                    canCreateSecrets={props.canCreateSecrets} errors={errors} path={(key) => servicePath(index, key)} testStatus={tests[entry.id]}
                    removable={draft.services.length > servicesField.min}
                    onChange={(change) => { setDraft((current) => ({ ...current, services: current.services.map((one) => (one.id === entry.id ? { ...one, ...change } : one)) })); setTests((current) => withoutKey(current, entry.id)); }}
                    onSecretSaved={(choice) => { setMadeSecrets((current) => [...current, choice]); }}
                    onRemove={() => { setDraft((current) => ({ ...current, services: current.services.filter((one) => one.id !== entry.id) })); }} />
                ))}
                {draft.services.length < servicesField.max ? (
                  <button type="button" className="secondary" onClick={() => {
                    const kind = servicesField.kinds[0] ?? "";
                    setDraft((current) => ({ ...current, services: [...current.services, { id: crypto.randomUUID(), name: setup.services[kind]?.label ?? kind, kind, url: "", secretId: "" }] }));
                  }}>{t("settings.addWidget.addService")}</button>
                ) : null}
              </fieldset>
            </section>
          )}
          <section hidden={step !== "options"}>
            <Field id="add-widget-title" label={t("settings.widgetEditor.title")} required error={errors.fields["title"]}>
              {(control) => <input {...control} type="text" maxLength={128} value={draft.title} onChange={(event) => { setDraft({ ...draft, title: event.target.value }); }} />}
            </Field>
            {fields.map((field) => (field.type === "services" ? null : (
              <SettingField key={field.key} field={field} value={draft.values[field.key]} error={errors.fields[`settings.${field.key}`]}
                onChange={(value) => { setDraft({ ...draft, values: { ...draft.values, [field.key]: value } }); }} />
            )))}
            <details className="more-options">
              <summary>{t("settings.addWidget.moreOptions")}</summary>
              <LayoutSettings ui={setup.ui} values={draft.values} choice={draft.layout} errors={errors.fields} onChange={(layout) => { setDraft({ ...draft, layout }); }} />
              {draft.storage === undefined || setup.storage === undefined ? null : (
                <StorageSettings purpose={setup.storage.purpose} limits={draft.storage} widgetId={undefined} errors={errors.fields} onChange={(storage) => { setDraft({ ...draft, storage }); }} />
              )}
              {draft.ownSources === undefined ? null : (
                <OwnSourceSettings kinds={(perUserOf(fields)?.kinds ?? []).map((kind) => setup.services[kind]?.label ?? kind).join(", ")} manifestMax={perUserOf(fields)?.max ?? 0}
                  limits={draft.ownSources} errors={errors.fields} onChange={(ownSources) => { setDraft({ ...draft, ownSources }); }} />
              )}
              {setup.sharedStorage === undefined ? null : <SharedStorageSettings purpose={setup.sharedStorage.purpose} size={setup.sharedStorage.size} widgetId={undefined} />}
            </details>
          </section>
          <section hidden={step !== "access"}>
            <p className="muted">{t("settings.widgetEditor.accessHelp")}{writes ? ` ${t("settings.widgetEditor.accessWriteHelp")}` : ""}</p>
            {draft.allowGroups.length === 0 && draft.allowUsers.length === 0 ? <p className="warning" role="note">{t("settings.widgetEditor.seenByNobody")}</p> : null}
            <WidgetAccessTable groups={props.groups} people={props.people} access={draft} writes={writes} sources={draft.ownSources !== undefined} onChange={(access) => { setDraft({ ...draft, ...access }); }} />
          </section>
          {widget === undefined ? null : (
            <>
              <section hidden={step !== "filters"}>
                <p className="muted">{t("settings.widgetEditor.filtersHelp")}</p>
                <ScopeRulesTable widgetId={widget.id} groups={props.groups} people={props.people} rules={rules} onChange={setRules} reloadKey={widget.version}
                  onTargetAdded={(target) => {
                    if ("groupId" in target && !groupsThatSee(props.groups, draft.allowGroups).some((group) => group.id === target.groupId)) {
                      setDraft({ ...draft, allowGroups: [...draft.allowGroups, target.groupId] });
                    } else if ("userId" in target && !draft.allowUsers.includes(target.userId)) {
                      setDraft({ ...draft, allowUsers: [...draft.allowUsers, target.userId] });
                    }
                  }} />
              </section>
              <section hidden={step !== "done"}>
                <p role="status">{seers.length === 0 ? t("settings.addWidget.doneNobody", { name: draft.title.trim() }) : t("settings.addWidget.done", { name: draft.title.trim(), who: seers.join(", ") })}</p>
              </section>
            </>
          )}
        </>
      )}
    </Dialog>
  );
}
