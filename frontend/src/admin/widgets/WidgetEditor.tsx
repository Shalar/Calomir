/**
 * Purpose: The edit dialog for one widget on Home (opens like the menu's item dialog). Adding one is AddWidgetWizard.
 * Responsibilities: In tabs named like the steps of adding a widget: Connect (its services, each with its saved secret
 *                   or a new one and the secret's address, and Test: ServiceEntries), Options (title, shown, its own
 *                   settings and More options: WidgetOptions), Who sees it (and who may change data) and, for widgets
 *                   with data filters or people views, What each sees (e.g. which Sonarr tags). One Save stores all of it.
 * Public APIs: WidgetEditor, EditorTab (from ./widget-editor-draft)
 * Dependencies: react, react-i18next, ../../api/http, ../../ui/Dialog, ../../ui/form-errors, ./ServiceEntries,
 *               ./WidgetOptions, ./WidgetAccessTable, ./ScopeRulesTable, ./widget-editor-draft, ./widget-admin-types
 * Notes: Required fields are checked before saving and the server's refusals are shown next to their field (see
 *        ui/form-errors); the tab holding the first problem opens and its field takes focus. Every tab stays mounted, so
 *        nothing typed is lost when switching. Secrets are chosen by name; their values never reach the browser. A
 *        secret can only be used with an address it allows, which the form points out before the server refuses it.
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { errorText, postJson, putJson } from "../../api/http.js";
import type { GroupName, PersonName } from "../../app/types.js";
import { Dialog } from "../../ui/Dialog.js";
import { formErrors, formErrorsFrom, NO_ERRORS, type FormErrors, type FormSpec } from "../../ui/form-errors.js";
import { ScopeRulesTable, type ScopeRule } from "./ScopeRulesTable.js";
import { ServiceEntries } from "./ServiceEntries.js";
import { WidgetAccessTable } from "./WidgetAccessTable.js";
import { WidgetOptions } from "./WidgetOptions.js";
import { accessInput, canChangeData, draftFor, groupsThatSee, hasDataFilters, limitsInput, missingFields, tabOf, type Draft, type EditorTab } from "./widget-editor-draft.js";
import type { AdminWidget, PackageView, SecretChoice, ServiceEntry } from "./widget-admin-types.js";

export type { EditorTab } from "./widget-editor-draft.js";

interface Props {
  readonly widget: AdminWidget;
  readonly packages: readonly PackageView[];
  readonly groups: readonly GroupName[];
  readonly people: readonly PersonName[];
  readonly secrets: readonly SecretChoice[];
  /** Whether the admin may add secrets (Manage secrets), right here for a service. */
  readonly canCreateSecrets: boolean;
  /** After saving. */
  readonly onSaved: () => Promise<void>;
  readonly onCancel: () => void;
  /** The tab to open on. */
  readonly initialTab?: EditorTab;
}

/** A record without one key (a service's old test result, once it changes). */
function withoutKey(record: Readonly<Record<string, string>>, key: string): Record<string, string> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

export function WidgetEditor(props: Props): JSX.Element {
  const { t } = useTranslation();
  const pkg = props.packages.find((candidate) => candidate.manifest.id === props.widget.type);
  const [draft, setDraft] = useState<Draft>(() => draftFor(props.widget, pkg));
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS);
  const [tests, setTests] = useState<Readonly<Record<string, string>>>({});
  const fields = pkg?.manifest.settings ?? [];
  const servicesField = fields.find((field) => field.type === "services");
  const [tab, setTab] = useState<EditorTab>(props.initialTab ?? (servicesField === undefined ? "options" : "connect"));
  const [rules, setRules] = useState<readonly ScopeRule[]>(props.widget.scopeRules);
  /** Secrets made from this dialog (so the choices know them before the page reloads). */
  const [created, setCreated] = useState<readonly SecretChoice[]>([]);
  const secrets = [...props.secrets, ...created.filter((made) => !props.secrets.some((secret) => secret.id === made.id))];

  const test = (entry: ServiceEntry): void => {
    setTests((current) => ({ ...current, [entry.id]: t("settings.widgetEditor.testing") }));
    postJson("/api/admin/widgets/service-test", { type: draft.type, kind: entry.kind, url: entry.url, ...(entry.secretId === "" ? {} : { secretId: entry.secretId }), ...(entry.choice === undefined ? {} : { choice: entry.choice }) }).then(
      () => { setTests((current) => ({ ...current, [entry.id]: t("settings.widgetEditor.works") })); },
      (caught: unknown) => { setTests((current) => ({ ...current, [entry.id]: errorText(caught) })); },
    );
  };
  // The saved services' addresses: people's own sign-ins stay with these, so changing one asks them to sign in again.
  const savedServices = servicesField === undefined ? undefined : props.widget.settings[servicesField.key];
  const savedUrls: Record<string, string> = Object.fromEntries((Array.isArray(savedServices) ? savedServices as { id?: unknown; url?: unknown }[] : [])
    .flatMap((entry) => (typeof entry.id === "string" && typeof entry.url === "string" ? [[entry.id, entry.url]] : [])));
  const writes = canChangeData(pkg?.manifest);
  const filters = hasDataFilters(pkg?.manifest);
  const viewers = groupsThatSee(props.groups, draft.allowGroups);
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
    if (next.first !== undefined) {
      setTab(tabOf(next.first, servicesField?.key));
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
      await putJson(`/api/admin/widgets/${props.widget.id}`, { version: props.widget.version, title: draft.title, enabled: draft.enabled, settings, ...accessInput(draft, props.groups, writes), ...limitsInput(draft) });
      if (filters) {
        // Rules only for groups and people that still see the widget (ticked, or inheriting from a ticked group).
        const seeing = new Set([...viewers.map((group) => group.id), ...draft.allowUsers]);
        await putJson(`/api/admin/widgets/${props.widget.id}/scope-rules`, { rules: rules.filter((rule) => seeing.has(rule.groupId ?? rule.userId)) });
      }
      await props.onSaved();
    } catch (caught: unknown) {
      fail(formErrorsFrom(caught, spec));
    }
  };

  const tabs: readonly { key: EditorTab; label: string }[] = [
    ...(servicesField === undefined ? [] : [{ key: "connect" as const, label: t("settings.addWidget.steps.connect") }]),
    { key: "options", label: t("settings.addWidget.steps.options") },
    { key: "access", label: t("settings.addWidget.steps.access") },
    ...(filters ? [{ key: "filters" as const, label: t("settings.addWidget.steps.filters") }] : []),
  ];
  const panel = (key: EditorTab): { readonly className: string; readonly id: string; readonly role: "tabpanel"; readonly "aria-labelledby": string; readonly hidden: boolean } => ({
    className: "dialog-panel", id: `widget-panel-${key}`, role: "tabpanel", "aria-labelledby": `widget-tab-${key}`, hidden: tab !== key,
  });
  return (
    <Dialog title={t("settings.widgetEditor.editTitle", { name: props.widget.title })} className="widget-dialog" error={errors.general} failure={errors === NO_ERRORS ? undefined : errors} onCancel={props.onCancel} onSubmit={() => { void save(); }}
      actions={<><button type="submit">{t("common.save")}</button><button type="button" className="secondary" onClick={props.onCancel}>{t("common.cancel")}</button></>}>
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
      {servicesField?.type !== "services" || pkg === undefined ? null : (
        <section {...panel("connect")}>
          <p className="muted">{t("settings.widgetEditor.connectHelp")}</p>
          <ServiceEntries field={servicesField} manifest={pkg.manifest} services={draft.services} secrets={secrets} canCreateSecrets={props.canCreateSecrets}
            errors={errors} tests={tests} widgetId={props.widget.id} onTest={test} saved={{ urls: savedUrls, signIns: props.widget.signIns }}
            onChange={(update) => { setDraft((current) => ({ ...current, services: update(current.services) })); }}
            onEntryChanged={(id) => { setTests((current) => withoutKey(current, id)); }}
            onSecretSaved={(choice) => { setCreated((current) => [...current, choice]); }} />
        </section>
      )}
      <section {...panel("options")}>
        {pkg === undefined ? null : (
          <WidgetOptions manifest={pkg.manifest} draft={draft} errors={errors.fields} widgetId={props.widget.id} moreOpen
            onChange={(change) => { setDraft((current) => ({ ...current, ...change })); }} />
        )}
      </section>
      <section {...panel("access")}>
        <p className="muted">{t("settings.widgetEditor.accessHelp")}{writes ? ` ${t("settings.widgetEditor.accessWriteHelp")}` : ""}</p>
        {draft.allowGroups.length === 0 && draft.allowUsers.length === 0 ? <p className="warning" role="note">{t("settings.widgetEditor.seenByNobody")}</p> : null}
        <WidgetAccessTable groups={props.groups} people={props.people} access={draft} writes={writes} sources={draft.ownSources !== undefined} onChange={(access) => { setDraft({ ...draft, ...access }); }} />
      </section>
      {filters ? (
        <section {...panel("filters")}>
          <p className="muted">{t("settings.widgetEditor.filtersHelp")}</p>
          <ScopeRulesTable widgetId={props.widget.id} groups={props.groups} people={props.people} rules={rules} onChange={setRules} reloadKey={props.widget.version}
            onTargetAdded={(target) => {
              if ("groupId" in target && !viewers.some((group) => group.id === target.groupId)) {
                setDraft({ ...draft, allowGroups: [...draft.allowGroups, target.groupId] });
              } else if ("userId" in target && !draft.allowUsers.includes(target.userId)) {
                setDraft({ ...draft, allowUsers: [...draft.allowUsers, target.userId] });
              }
            }} />
        </section>
      ) : null}
    </Dialog>
  );
}
