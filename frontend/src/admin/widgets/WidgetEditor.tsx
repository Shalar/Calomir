/**
 * Purpose: The add/edit dialog for one widget on Home (opens like the menu's item dialog).
 * Responsibilities: In three tabs (Setup, Access, Data filters): choose the package (new widgets), title and enabled
 *                   flag; fill in the settings its manifest declares, including service entries (ServiceEntryEditor:
 *                   name, kind, a saved secret of the pair the service takes or a new one (NewSecretDialog), its address); choose
 *                   who sees it (read only) and who may also change data; and, once saved, what each of those groups
 *                   sees (e.g. which Sonarr tags). One Save stores all of it.
 * Public APIs: WidgetEditor, EditorTab (from ./widget-editor-draft)
 * Dependencies: react, react-i18next, ../../api/http, ../../ui/Dialog, ../../ui/Field, ../../ui/form-errors,
 *               ./WidgetAccessTable, ./ScopeRulesTable, ./ServiceEntryEditor, ./NewSecretDialog, ./LayoutSettings, ./widget-admin-types
 * Notes: "Enter a new one…" opens the New secret dialog (tested before it's saved); the saved secret is then chosen
 *        for its entry. Required fields are checked before saving and the server's refusals are shown next to their field (see
 *        ui/form-errors); the tab holding the first problem opens and its field takes focus.
 *        Secrets are chosen by name; their values never reach the browser. A secret can only be used with an address
 *        it allows, which the form points out before the server refuses it. A new widget's tags can only be listed
 *        after its services are saved, so the page reopens it right after the first save.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, postJson, putJson } from "../../api/http.js";
import type { GroupName, PersonName } from "../../app/types.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import { ScopeRulesTable, type ScopeRule } from "./ScopeRulesTable.js";
import { NewSecretDialog } from "./NewSecretDialog.js";
import { secretLabel, ServiceEntryEditor } from "./ServiceEntryEditor.js";
import { draftFor, groupsThatSee, missingFields, perUserOf, tabOf, type Draft, type EditorTab } from "./widget-editor-draft.js";

export type { EditorTab } from "./widget-editor-draft.js";
import { LayoutSettings, layoutInput } from "./LayoutSettings.js";
import { StorageSettings } from "./StorageSettings.js";
import { SharedStorageSettings } from "./SharedStorageSettings.js";
import { OwnSourceSettings } from "./OwnSourceSettings.js";
import { WidgetAccessTable } from "./WidgetAccessTable.js";
import { secretKindOf, type AdminWidget, type PackageView, type SecretChoice, type ServiceEntry } from "./widget-admin-types.js";

interface Props {
  readonly widget: AdminWidget | undefined;
  readonly packages: readonly PackageView[];
  readonly groups: readonly GroupName[];
  readonly people: readonly PersonName[];
  readonly secrets: readonly SecretChoice[];
  /** Whether the admin may add secrets (Manage secrets), right here for a service. */
  readonly canCreateSecrets: boolean;
  /** After saving; gets the widget's id (new or existing) and whether it was just created. */
  readonly onSaved: (id: string, created: boolean) => Promise<void>;
  readonly onCancel: () => void;
  /** The tab to open on (a new widget reopens on its data filters). */
  readonly initialTab?: EditorTab;
}

export function WidgetEditor(props: Props): JSX.Element {
  const { t } = useTranslation();
  const usable = props.packages.filter((pkg) => pkg.enabled || pkg.manifest.id === props.widget?.type);
  // A new widget starts shown to Administrators, so it can't be saved seen by nobody without noticing.
  const starters = props.groups.filter((group) => group.key === "administrators").map((group) => group.id);
  const [draft, setDraft] = useState<Draft>(() => draftFor(props.widget, usable.find((pkg) => pkg.manifest.id === props.widget?.type) ?? usable[0], starters));
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [tests, setTests] = useState<Readonly<Record<string, string>>>({});
  const [tab, setTab] = useState<EditorTab>(props.initialTab ?? "setup");
  const [rules, setRules] = useState<readonly ScopeRule[]>(props.widget?.scopeRules ?? []);
  /** The service entry the New secret dialog is open for. */
  const [newSecretFor, setNewSecretFor] = useState<string | undefined>(undefined);
  /** Secrets made from this dialog (so the choices know them before the page reloads). */
  const [created, setCreated] = useState<readonly SecretChoice[]>([]);
  const secrets = [...props.secrets, ...created];
  // A new widget opened before the package list caught up (e.g. right after enabling one) starts once one is usable.
  const firstUsable = usable[0];
  useEffect(() => {
    if (props.widget === undefined && draft.type === "" && firstUsable !== undefined) {
      setDraft(draftFor(undefined, firstUsable, starters));
    }
  }, [props.widget, draft.type, firstUsable]);
  const pkg = props.packages.find((candidate) => candidate.manifest.id === draft.type);
  const fields = pkg?.manifest.settings ?? [];
  const servicesField = fields.find((field) => field.type === "services");

  const setEntry = (index: number, change: Partial<ServiceEntry>): void => {
    setDraft((current) => ({ ...current, services: current.services.map((entry, at) => (at === index ? { ...entry, ...change } : entry)) }));
  };
  const test = (entry: ServiceEntry): void => {
    setTests({ ...tests, [entry.id]: t("settings.widgetEditor.testing") });
    postJson("/api/admin/widgets/service-test", { type: draft.type, kind: entry.kind, url: entry.url, ...(entry.secretId === "" ? {} : { secretId: entry.secretId }), ...(entry.choice === undefined ? {} : { choice: entry.choice }) }).then(
      () => { setTests((current) => ({ ...current, [entry.id]: t("settings.widgetEditor.works") })); },
      (caught: unknown) => { setTests((current) => ({ ...current, [entry.id]: errorText(caught) })); },
    );
  };
  // Changing data: write actions, or writing the widget's shared storage.
  const writes = (pkg?.manifest.actions.some((action) => action.access === "write") ?? false) || pkg?.manifest.sharedStorage !== undefined;
  const filters = pkg?.manifest.actions.some((action) => (action.filters?.length ?? 0) > 0 || action.people !== undefined) ?? false;
  /** Groups that may change data: ones that see it, not Guest, and only if the widget can change anything at all. */
  const writeGroups = (): string[] => (writes ? draft.writeGroups.filter((id) => draft.allowGroups.includes(id) && props.groups.find((group) => group.id === id)?.key !== "guest") : []);
  const viewers = groupsThatSee(props.groups, draft.allowGroups);
  /** People who may change data: ones who see it, and only if the widget can change anything. */
  const writeUsers = (): string[] => (writes ? draft.writeUsers.filter((id) => draft.allowUsers.includes(id)) : []);
  const limits = (): Record<string, string | number | null | readonly string[]> => ({
    ...layoutInput(draft.layout),
    ...(draft.storage === undefined ? {} : { storagePerUser: draft.storage.perUser, storageTotal: draft.storage.total }),
    ...(draft.ownSources === undefined ? {} : { personalMax: draft.ownSources.max, personalOrigins: draft.ownSources.origins.split(/\s+/).filter((origin) => origin !== "") }),
  });
  const ownSourcesOn = draft.ownSources !== undefined;
  const access = (): Record<string, readonly string[]> => ({
    allowGroups: draft.allowGroups, writeGroups: writeGroups(), allowUsers: draft.allowUsers, writeUsers: writeUsers(),
    ...(ownSourcesOn ? { sourceGroups: draft.sourceGroups.filter((id) => props.groups.find((group) => group.id === id)?.key !== "guest"), sourceUsers: draft.sourceUsers } : {}),
  });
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
      [`settings.${servicesField.key}.*.secretId`]: { required: t("settings.widgetEditor.secretRequired") },
      [`settings.${servicesField.key}.*.choice`]: { required: t("settings.widgetEditor.choiceRequired"), invalid: t("settings.widgetEditor.choiceRequired") },
    }),
  };
  const fail = (next: FormErrors): void => {
    setErrors(next);
    if (next.first !== undefined) {
      setTab(tabOf(next.first));
    }
  };
  const save = async (): Promise<void> => {
    const missing = missingFields(draft, servicesField?.key, pkg?.manifest);
    if (missing.length > 0) {
      fail(formErrors(missing, spec));
      return;
    }
    setErrors(NO_ERRORS);
    // A service each person signs in to is saved without a secret (people bring their own).
    const services = draft.services.map((entry) => {
      if (pkg?.manifest.services[entry.kind]?.userSignIn !== true) {
        return entry;
      }
      return { id: entry.id, name: entry.name, kind: entry.kind, url: entry.url };
    });
    const settings = { ...draft.values, ...(servicesField === undefined ? {} : { [servicesField.key]: services }) };
    try {
      if (props.widget === undefined) {
        const created = await postJson<{ id: string }>("/api/admin/widgets", { type: draft.type, title: draft.title, enabled: draft.enabled, settings, ...access(), ...limits() });
        await props.onSaved(created.id, true);
      } else {
        await putJson(`/api/admin/widgets/${props.widget.id}`, { version: props.widget.version, title: draft.title, enabled: draft.enabled, settings, ...access(), ...limits() });
        if (filters) {
          // Rules only for groups and people that still see the widget (ticked, or inheriting from a ticked group).
          const seeing = new Set([...viewers.map((group) => group.id), ...draft.allowUsers]);
          await putJson(`/api/admin/widgets/${props.widget.id}/scope-rules`, { rules: rules.filter((rule) => seeing.has(rule.groupId ?? rule.userId)) });
        }
        await props.onSaved(props.widget.id, false);
      }
    } catch (caught: unknown) {
      fail(formErrorsFrom(caught, spec));
    }
  };

  const tabs: readonly { key: EditorTab; label: string }[] = [
    { key: "setup", label: t("settings.widgetEditor.tabs.setup") }, { key: "access", label: t("settings.widgetEditor.tabs.access") },
    ...(filters ? [{ key: "filters" as const, label: t("settings.widgetEditor.tabs.filters") }] : []),
  ];
  const heading = props.widget === undefined ? t("settings.widgetEditor.addTitle") : t("settings.widgetEditor.editTitle", { name: props.widget.title });
  // The entry the New secret dialog is open for, and its kind's pair.
  const newEntry = draft.services.find((entry) => entry.id === newSecretFor);
  const newKind = newEntry === undefined ? undefined : pkg?.manifest.services[newEntry.kind];
  return (
    <>
    <Dialog title={heading} className="widget-dialog" error={errors.general} failure={errors === NO_ERRORS ? undefined : errors} onCancel={props.onCancel} onSubmit={() => { void save(); }}
      actions={<><button type="submit" disabled={draft.type === ""}>{t("common.save")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
      <div className="dialog-tabs" role="tablist" aria-label={t("settings.widgetEditor.sections")} onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (step !== 0) {
          const next = tabs[(tabs.findIndex((candidate) => candidate.key === tab) + step + tabs.length) % tabs.length];
          if (next !== undefined) {
            setTab(next.key);
            document.getElementById(`widget-tab-${next.key}`)?.focus();
          }
        }
      }}>
        {tabs.map((candidate) => (
          <button key={candidate.key} id={`widget-tab-${candidate.key}`} type="button" role="tab" className={`tab${candidate.key === tab ? " active" : ""}`}
            aria-selected={candidate.key === tab} aria-controls={`widget-panel-${candidate.key}`} tabIndex={candidate.key === tab ? 0 : -1}
            {...(candidate.key === tab ? { "data-autofocus": true } : {})}
            onClick={() => { setTab(candidate.key); }}>{candidate.label}</button>
        ))}
      </div>
      {/* Every panel stays mounted (just hidden), so nothing typed is lost when switching tabs. */}
      <section className="dialog-panel" id="widget-panel-setup" role="tabpanel" aria-labelledby="widget-tab-setup" hidden={tab !== "setup"}>
        <p className="muted">{t("settings.widgetEditor.setupHelp")}</p>
        {props.widget === undefined ? (
          <>
            <Field id="widget-type" label={t("settings.widgetEditor.widget")} help={usable.length === 0 ? t("settings.widgetEditor.enableFirst") : undefined}>
              {(control) => (
                <select {...control} value={draft.type} onChange={(event) => { setDraft(draftFor(undefined, props.packages.find((candidate) => candidate.manifest.id === event.target.value), starters)); }}>
                  {usable.map((candidate) => <option key={candidate.manifest.id} value={candidate.manifest.id}>{candidate.manifest.title}</option>)}
                </select>
              )}
            </Field>
          </>
        ) : null}
        <Field id="widget-title" label={t("settings.widgetEditor.title")} required error={errors.fields["title"]}>
          {(control) => <input {...control} type="text" maxLength={128} value={draft.title} onChange={(event) => { setDraft({ ...draft, title: event.target.value }); }} />}
        </Field>
        <label className="inline"><input type="checkbox" checked={draft.enabled} onChange={(event) => { setDraft({ ...draft, enabled: event.target.checked }); }} /> {t("settings.widgetEditor.shown")}</label>
        {fields.map((field) => {
          const id = `widget-setting-${field.key}`;
          const value = draft.values[field.key];
          const fieldError = errors.fields[`settings.${field.key}`];
          const set = (next: string | number | boolean): void => { setDraft({ ...draft, values: { ...draft.values, [field.key]: next } }); };
          switch (field.type) {
            case "number":
              return <Field key={field.key} id={id} label={field.label} error={fieldError}>{(control) => <input {...control} type="number" min={field.min} max={field.max} value={Number(value ?? field.default)} onChange={(event) => { set(Number(event.target.value)); }} />}</Field>;
            case "boolean":
              return <label key={field.key} className="inline"><input type="checkbox" checked={value === true} onChange={(event) => { set(event.target.checked); }} /> {field.label}</label>;
            case "text":
              return <Field key={field.key} id={id} label={field.label} optional error={fieldError}>{(control) => <input {...control} type="text" maxLength={field.maxLength} value={String(value ?? "")} onChange={(event) => { set(event.target.value); }} />}</Field>;
            case "enum":
              return <Field key={field.key} id={id} label={field.label} error={fieldError}>{(control) => <select {...control} value={String(value ?? field.default)} onChange={(event) => { set(event.target.value); }}>{field.options.map((option) => <option key={option} value={option}>{option.charAt(0).toUpperCase() + option.slice(1)}</option>)}</select>}</Field>;
            case "services":
              return (
                <fieldset key={field.key} className="choice service-entries">
                  <legend>{field.label}</legend>
                  {draft.services.map((entry, index) => (
                    <ServiceEntryEditor key={entry.id} entry={entry} position={index + 1} kinds={field.kinds} manifest={pkg?.manifest} secrets={secrets} widgetId={props.widget?.id}
                      canCreateSecrets={props.canCreateSecrets} errors={errors} path={(key) => servicePath(index, key)} testStatus={tests[entry.id]}
                      onChange={(change) => { setEntry(index, change); }}
                      onNewSecret={() => { setNewSecretFor(entry.id); }}
                      onTest={() => { test(entry); }}
                      onRemove={() => { setDraft({ ...draft, services: draft.services.filter((_, at) => at !== index) }); }} />
                  ))}
                  {draft.services.length < field.max
                    ? <button type="button" className="secondary" onClick={() => { setDraft({ ...draft, services: [...draft.services, { id: crypto.randomUUID(), name: "", kind: field.kinds[0] ?? "", url: "", secretId: "" }] }); }}>{t("settings.widgetEditor.addService")}</button>
                    : null}
                </fieldset>
              );
          }
        })}
        {draft.ownSources === undefined ? null : (
          <OwnSourceSettings kinds={(perUserOf(fields)?.kinds ?? []).map((kind) => pkg?.manifest.services[kind]?.label ?? kind).join(", ")} manifestMax={perUserOf(fields)?.max ?? 0}
            limits={draft.ownSources} errors={errors.fields} onChange={(ownSources) => { setDraft({ ...draft, ownSources }); }} />
        )}
        {draft.storage === undefined || pkg?.manifest.storage === undefined ? null : (
          <StorageSettings purpose={pkg.manifest.storage.purpose} limits={draft.storage} widgetId={props.widget?.id} errors={errors.fields}
            onChange={(storage) => { setDraft({ ...draft, storage }); }} />
        )}
        {pkg === undefined ? null : (
          <LayoutSettings ui={pkg.manifest.ui} values={draft.values} choice={draft.layout} errors={errors.fields} onChange={(layout) => { setDraft({ ...draft, layout }); }} />
        )}
        {pkg?.manifest.sharedStorage === undefined ? null : (
          <SharedStorageSettings purpose={pkg.manifest.sharedStorage.purpose} size={pkg.manifest.sharedStorage.size} widgetId={props.widget?.id} />
        )}
      </section>
      <section className="dialog-panel" id="widget-panel-access" role="tabpanel" aria-labelledby="widget-tab-access" hidden={tab !== "access"}>
        <p className="muted">{t("settings.widgetEditor.accessHelp")}{writes ? ` ${t("settings.widgetEditor.accessWriteHelp")}` : ""}</p>
        {draft.allowGroups.length === 0 && draft.allowUsers.length === 0 ? <p className="warning" role="note">{t("settings.widgetEditor.seenByNobody")}</p> : null}
        <WidgetAccessTable groups={props.groups} people={props.people} access={draft} writes={writes} sources={ownSourcesOn} onChange={(access) => { setDraft({ ...draft, ...access }); }} />
      </section>
      {filters ? (
        <section className="dialog-panel" id="widget-panel-filters" role="tabpanel" aria-labelledby="widget-tab-filters" hidden={tab !== "filters"}>
          {props.widget === undefined
            ? <p className="muted">{t("settings.widgetEditor.saveFirst")}</p>
            : (
              <>
                <p className="muted">{t("settings.widgetEditor.filtersHelp")}</p>
                <ScopeRulesTable widgetId={props.widget.id} groups={props.groups} people={props.people} rules={rules} onChange={setRules} reloadKey={props.widget.version}
                  onTargetAdded={(target) => {
                    if ("groupId" in target && !viewers.some((group) => group.id === target.groupId)) {
                      setDraft({ ...draft, allowGroups: [...draft.allowGroups, target.groupId] });
                    } else if ("userId" in target && !draft.allowUsers.includes(target.userId)) {
                      setDraft({ ...draft, allowUsers: [...draft.allowUsers, target.userId] });
                    }
                  }} />
              </>
            )}
        </section>
      ) : null}
    </Dialog>
    {/* Beside the editor, not inside its form: a submit inside would bubble through the portal and save the widget. */}
    {newEntry === undefined || newKind === undefined ? null : (
      <NewSecretDialog kinds={[secretKindOf(newEntry.kind, newKind, pkg?.manifest.title ?? "")]}
        name={newEntry.name.trim() === "" ? `${newKind.label} ${secretLabel(newKind.secret, t)}` : `${newEntry.name.trim()} ${secretLabel(newKind.secret, t)}`}
        address={newEntry.url}
        onCancel={() => { setNewSecretFor(undefined); }}
        onSaved={(saved) => {
          setCreated((current) => [...current, saved.choice]);
          const index = draft.services.findIndex((entry) => entry.id === newEntry.id);
          setEntry(index, { secretId: saved.choice.id, url: saved.address, choice: saved.choice.choices?.[0] });
          setNewSecretFor(undefined);
        }} />
    )}
    </>
  );
}
