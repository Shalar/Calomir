/**
 * Purpose: The add/edit dialog for one widget on Home (opens like the menu's item dialog).
 * Responsibilities: In three tabs (Setup, Access, Data filters): choose the package (new widgets), title and enabled
 *                   flag; fill in the settings its manifest declares, including service entries (ServiceEntryEditor:
 *                   name, kind, address and a secret of the type the service takes, new or existing); choose
 *                   who sees it (read only) and who may also change data; and, once saved, what each of those groups
 *                   sees (e.g. which Sonarr tags). One Save stores all of it.
 * Public APIs: WidgetEditor, EditorTab
 * Dependencies: react, react-i18next, ../../api/http, ../../ui/Dialog, ../../ui/Field, ../../ui/form-errors,
 *               ./WidgetAccessTable, ./ScopeRulesTable, ./ServiceEntryEditor, ./widget-admin-types
 * Notes: Secrets typed here are created first on Save (named after the service, allowed only to its address), then
 *        the widget is saved pointing at them; a failed widget save keeps them chosen, so trying again doesn't add
 *        them twice. Required fields are checked before saving and the server's refusals are shown next to their field (see
 *        ui/form-errors); the tab holding the first problem opens and its field takes focus.
 *        Secrets are chosen by name; their values never reach the browser. A secret can only be used with an address
 *        it allows, which the form points out before the server refuses it. A new widget's tags can only be listed
 *        after its services are saved, so the page reopens it right after the first save.
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, errorText, postJson, putJson } from "../../api/http.js";
import type { FieldIssue } from "../../api/field-issues.js";
import type { GroupName, PersonName } from "../../app/types.js";
import { Dialog } from "../../ui/Dialog.js";
import { Field } from "../../ui/Field.js";
import { formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import { ScopeRulesTable, type ScopeRule } from "./ScopeRulesTable.js";
import { newSecretIssues, secretLabel, ServiceEntryEditor, type NewSecret } from "./ServiceEntryEditor.js";
import { StorageSettings, type StorageLimits } from "./StorageSettings.js";
import { WidgetAccessTable } from "./WidgetAccessTable.js";
import type { AdminWidget, Manifest, PackageView, SecretChoice, ServiceEntry, SettingField } from "./widget-admin-types.js";

interface Draft {
  readonly type: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly values: Readonly<Record<string, string | number | boolean>>;
  readonly services: readonly ServiceEntry[];
  readonly allowGroups: readonly string[];
  readonly writeGroups: readonly string[];
  readonly allowUsers: readonly string[];
  readonly writeUsers: readonly string[];
  /** Storage limits, for widgets whose manifest declares storage. */
  readonly storage: StorageLimits | undefined;
}

function defaults(fields: readonly SettingField[]): Record<string, string | number | boolean> {
  const values: Record<string, string | number | boolean> = {};
  for (const field of fields) {
    if (field.type !== "services") {
      values[field.key] = field.default;
    }
  }
  return values;
}

function draftFor(widget: AdminWidget | undefined, pkg: PackageView | undefined): Draft {
  const fields = pkg?.manifest.settings ?? [];
  const servicesKey = fields.find((field) => field.type === "services")?.key;
  const stored = widget?.settings ?? {};
  const values = defaults(fields);
  for (const field of fields) {
    const value = stored[field.key];
    if (field.type !== "services" && (typeof value === "string" || typeof value === "number" || typeof value === "boolean")) {
      values[field.key] = value;
    }
  }
  const services = servicesKey === undefined ? [] : stored[servicesKey];
  return {
    type: pkg?.manifest.id ?? "", title: widget?.title ?? pkg?.manifest.title ?? "", enabled: widget?.enabled ?? true, values,
    services: Array.isArray(services) ? (services as ServiceEntry[]).map((entry) => ({ ...entry, secretId: (entry.secretId as string | undefined) ?? "" })) : [], allowGroups: widget?.allowGroups ?? [], writeGroups: widget?.writeGroups ?? [],
    allowUsers: widget?.allowUsers ?? [], writeUsers: widget?.writeUsers ?? [],
    // A new widget starts at the manifest's recommendation per person, unlimited in total.
    storage: pkg?.manifest.storage === undefined ? undefined : { perUser: widget?.storagePerUser ?? pkg.manifest.storage.perUser, total: widget?.storageTotal ?? null },
  };
}

/** Groups that see the widget: the ticked ones and every group inheriting from one of them (Guest only if ticked). */
function groupsThatSee(groups: readonly GroupName[], allowed: readonly string[]): GroupName[] {
  const seeing = new Set(allowed);
  let grew = true;
  while (grew) {
    grew = false;
    for (const group of groups) {
      if (!seeing.has(group.id) && group.key !== "guest" && group.parents.some((parent) => seeing.has(parent))) {
        seeing.add(group.id);
        grew = true;
      }
    }
  }
  return groups.filter((group) => seeing.has(group.id));
}

export type EditorTab = "setup" | "access" | "filters";

/** The tab that shows the field at `path` (a path in the save request). */
function tabOf(path: string): EditorTab {
 return /^(allow|write)(Groups|Users)/.test(path) ? "access" : path.startsWith("rules") ? "filters" : "setup";
}

/** Required fields left empty, as the server would report them (so both show the same way). */
function missingFields(draft: Draft, servicesKey: string | undefined, manifest: Manifest | undefined, creating: Readonly<Record<string, NewSecret>>): FieldIssue[] {
  const issues: FieldIssue[] = draft.title.trim() === "" ? [{ path: "title", code: "required" }] : [];
  draft.services.forEach((entry, index) => {
    const base = `settings.${servicesKey ?? ""}.${String(index)}`;
    const spec = manifest?.services[entry.kind]?.secret;
    const typed = creating[entry.id];
    if (entry.name.trim() === "") {
      issues.push({ path: `${base}.name`, code: "required" });
    }
    // A private address's entry takes its address from the secret.
    if (spec?.type !== "address" && entry.url.trim() === "") {
      issues.push({ path: `${base}.url`, code: "required" });
    }
    if (typed !== undefined) {
      issues.push(...newSecretIssues(spec, typed, base));
    } else if (entry.secretId === "" && spec?.type !== "none") {
      issues.push({ path: `${base}.secretId`, code: "required" });
    }
  });
  return issues;
}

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
  const [draft, setDraft] = useState<Draft>(() => draftFor(props.widget, usable.find((pkg) => pkg.manifest.id === props.widget?.type) ?? usable[0]));
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [tests, setTests] = useState<Readonly<Record<string, string>>>({});
  const [tab, setTab] = useState<EditorTab>(props.initialTab ?? "setup");
  const [rules, setRules] = useState<readonly ScopeRule[]>(props.widget?.scopeRules ?? []);
  /** Secrets being typed, by service entry id. */
  const [creating, setCreating] = useState<Readonly<Record<string, NewSecret>>>({});
  /** Secrets this dialog created (so a retried save and the choices know them before the page reloads). */
  const [created, setCreated] = useState<readonly SecretChoice[]>([]);
  const secrets = [...props.secrets, ...created];
  // A new widget opened before the package list caught up (e.g. right after enabling one) starts once one is usable.
  const firstUsable = usable[0];
  useEffect(() => {
    if (props.widget === undefined && draft.type === "" && firstUsable !== undefined) {
      setDraft(draftFor(undefined, firstUsable));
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
    postJson("/api/admin/widgets/service-test", { type: draft.type, kind: entry.kind, url: entry.url, ...(entry.secretId === "" ? {} : { secretId: entry.secretId }) }).then(
      () => { setTests((current) => ({ ...current, [entry.id]: t("settings.widgetEditor.works") })); },
      (caught: unknown) => { setTests((current) => ({ ...current, [entry.id]: errorText(caught) })); },
    );
  };
  const writes = pkg?.manifest.actions.some((action) => action.access === "write") ?? false;
  const filters = pkg?.manifest.actions.some((action) => action.scope !== undefined) ?? false;
  /** Groups that may change data: ones that see it, not Guest, and only if the widget can change anything at all. */
  const writeGroups = (): string[] => (writes ? draft.writeGroups.filter((id) => draft.allowGroups.includes(id) && props.groups.find((group) => group.id === id)?.key !== "guest") : []);
  const viewers = groupsThatSee(props.groups, draft.allowGroups);
  /** People who may change data: ones who see it, and only if the widget can change anything. */
  const writeUsers = (): string[] => (writes ? draft.writeUsers.filter((id) => draft.allowUsers.includes(id)) : []);
  const limits = (): Record<string, number | null> => (draft.storage === undefined ? {} : { storagePerUser: draft.storage.perUser, storageTotal: draft.storage.total });
  const access = (): Record<string, readonly string[]> => ({ allowGroups: draft.allowGroups, writeGroups: writeGroups(), allowUsers: draft.allowUsers, writeUsers: writeUsers() });
  const servicePath = (index: number, key: string): string => `settings.${servicesField?.key ?? ""}.${String(index)}.${key}`;
  const spec: FormSpec = {
    title: { required: t("settings.widgetEditor.titleRequired") },
    storagePerUser: { too_big: t("settings.widgetEditor.storageTooBig"), invalid: t("settings.widgetEditor.storageTooBig") },
    storageTotal: { too_big: t("settings.widgetEditor.storageTooBig"), invalid: t("settings.widgetEditor.storageTooBig") },
    ...Object.fromEntries(fields.filter((field) => field.type !== "services").map((field) => [`settings.${field.key}`, {}])),
    ...(servicesField === undefined ? {} : {
      [`settings.${servicesField.key}.*.name`]: { required: t("settings.widgetEditor.serviceNameRequired") },
      [`settings.${servicesField.key}.*.kind`]: {},
      [`settings.${servicesField.key}.*.url`]: { required: t("settings.widgetEditor.addressRequired"), invalid_url: t("settings.widgetEditor.addressFormat"), invalid: t("settings.widgetEditor.addressParts") },
      [`settings.${servicesField.key}.*.secretId`]: { required: t("settings.widgetEditor.secretRequired") },
      [`settings.${servicesField.key}.*.secret.value`]: { required: t("settings.widgetEditor.secretValueRequired"), invalid: t("settings.widgetEditor.secretCharacters") },
      [`settings.${servicesField.key}.*.secret.username`]: { required: t("settings.widgetEditor.usernameRequired"), invalid: t("settings.widgetEditor.usernameCharacters") },
      [`settings.${servicesField.key}.*.secret.password`]: { required: t("settings.widgetEditor.passwordRequired"), invalid: t("settings.widgetEditor.secretCharacters") },
      [`settings.${servicesField.key}.*.secret.address`]: { required: t("settings.widgetEditor.privateAddressRequired"), invalid_url: t("settings.widgetEditor.privateAddressFormat"), invalid: t("settings.widgetEditor.privateAddressFormat") },
      [`settings.${servicesField.key}.*.secret.name`]: { duplicate: t("settings.secrets.nameTaken") },
    }),
  };
  const fail = (next: FormErrors): void => {
    setErrors(next);
    if (next.first !== undefined) {
      setTab(tabOf(next.first));
    }
  };
  /**
   * Adds the secrets typed in the form, one per entry, and returns the entries pointing at them (undefined if one
   * failed: its error is shown next to the entry). Each is allowed only to its entry's address.
   */
  const createSecrets = async (): Promise<ServiceEntry[] | undefined> => {
    const names = new Set(secrets.map((secret) => secret.name));
    let services = [...draft.services];
    for (const [index, entry] of services.entries()) {
      const typed = creating[entry.id];
      const kind = pkg?.manifest.services[entry.kind];
      if (typed === undefined || kind === undefined || kind.secret.type === "none") {
        continue;
      }
      const label = secretLabel(kind.secret, t);
      let name = `${entry.name.trim()} ${label}`.slice(0, 120);
      for (let count = 2; names.has(name); count += 1) {
        name = `${entry.name.trim()} ${label} ${String(count)}`.slice(0, 128);
      }
      const description = t("settings.widgetEditor.newSecretDescription", { label, service: kind.label, widget: draft.title.trim() });
      const value = kind.secret.type === "login" ? { username: typed.username, password: typed.password }
        : kind.secret.type === "address" ? { address: typed.address.trim() } : { value: typed.value };
      const body = { type: kind.secret.type, name, description, ...value, ...(kind.secret.type === "address" ? {} : { allowedOrigins: [new URL(entry.url).origin] }) };
      try {
        const made = await postJson<{ id: string }>("/api/admin/secrets", body);
        names.add(name);
        const choice: SecretChoice = { id: made.id, name, type: kind.secret.type, allowedOrigins: kind.secret.type === "address" ? [new URL(typed.address.trim()).origin] : [new URL(entry.url).origin] };
        setCreated((current) => [...current, choice]);
        services = services.map((candidate) => (candidate.id === entry.id ? { ...candidate, secretId: made.id } : candidate));
        setDraft((current) => ({ ...current, services: current.services.map((candidate) => (candidate.id === entry.id ? { ...candidate, secretId: made.id } : candidate)) }));
        setCreating((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== entry.id)));
      } catch (caught: unknown) {
        // The secret's own field issues ("value", "address", ...) belong to this entry's secret fields.
        const base = servicePath(index, "secret");
        const local = caught instanceof ApiError && caught.fields.length > 0
          ? formErrors(caught.fields.map((issue) => ({ ...issue, path: `${base}.${issue.path === "allowedOrigins" || issue.path.startsWith("allowedOrigins.") ? "value" : issue.path}` })), spec)
          : formErrorsFrom(caught, spec);
        fail(local);
        return undefined;
      }
    }
    return services;
  };
  const save = async (): Promise<void> => {
    const missing = missingFields(draft, servicesField?.key, pkg?.manifest, creating);
    if (missing.length > 0) {
      fail(formErrors(missing, spec));
      return;
    }
    setErrors(NO_ERRORS);
    const services = await createSecrets();
    if (services === undefined) {
      return;
    }
    // A service that takes no secret is saved without one.
    const saved = services.map((entry) => (pkg?.manifest.services[entry.kind]?.secret.type === "none" ? { id: entry.id, name: entry.name, kind: entry.kind, url: entry.url } : entry));
    const settings = { ...draft.values, ...(servicesField === undefined ? {} : { [servicesField.key]: saved }) };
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
  return (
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
                <select {...control} value={draft.type} onChange={(event) => { setDraft(draftFor(undefined, props.packages.find((candidate) => candidate.manifest.id === event.target.value))); }}>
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
              return <Field key={field.key} id={id} label={field.label} error={fieldError}>{(control) => <select {...control} value={String(value ?? field.default)} onChange={(event) => { set(event.target.value); }}>{field.options.map((option) => <option key={option}>{option}</option>)}</select>}</Field>;
            case "services":
              return (
                <fieldset key={field.key} className="choice service-entries">
                  <legend>{field.label}</legend>
                  {draft.services.map((entry, index) => (
                    <ServiceEntryEditor key={entry.id} entry={entry} position={index + 1} kinds={field.kinds} manifest={pkg?.manifest} secrets={secrets}
                      canCreateSecrets={props.canCreateSecrets} creating={creating[entry.id]} errors={errors} path={(key) => servicePath(index, key)} testStatus={tests[entry.id]}
                      onChange={(change) => { setEntry(index, change); }}
                      onCreating={(next) => { setCreating((current) => ({ ...Object.fromEntries(Object.entries(current).filter(([id]) => id !== entry.id)), ...(next === undefined ? {} : { [entry.id]: next }) })); }}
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
        {draft.storage === undefined || pkg?.manifest.storage === undefined ? null : (
          <StorageSettings purpose={pkg.manifest.storage.purpose} limits={draft.storage} widgetId={props.widget?.id} errors={errors.fields}
            onChange={(storage) => { setDraft({ ...draft, storage }); }} />
        )}
      </section>
      <section className="dialog-panel" id="widget-panel-access" role="tabpanel" aria-labelledby="widget-tab-access" hidden={tab !== "access"}>
        <p className="muted">{t("settings.widgetEditor.accessHelp")}{writes ? ` ${t("settings.widgetEditor.accessWriteHelp")}` : ""}</p>
        <WidgetAccessTable groups={props.groups} people={props.people} access={draft} writes={writes} onChange={(access) => { setDraft({ ...draft, ...access }); }} />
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
  );
}
