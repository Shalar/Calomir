/**
 * Purpose: The widget editor's draft: what the dialog edits, and the checks it makes before saving.
 * Responsibilities: Build a draft from a widget and its package (settings with defaults, services, access, storage and
 *                   own-source limits, width and height on Home); list the groups that see a widget (inheritance); say which tab shows a field;
 *                   find required fields left empty, as the server would report them; and build the access and limits
 *                   a save sends (the same for adding a widget and for editing one).
 * Public APIs: Draft, draftFor, perUserOf, groupsThatSee, EditorTab, tabOf, missingFields, canChangeData, hasDataFilters,
 *              accessInput, limitsInput
 * Dependencies: ../../api/field-issues, ../../app/types, ./LayoutSettings, ./OwnSourceSettings, ./StorageSettings, ./widget-admin-types
 * Notes: Pure helpers for WidgetEditor; the server stays the authority on every check.
 */
import type { FieldIssue } from "../../api/field-issues.js";
import type { GroupName } from "../../app/types.js";
import { layoutInput, type LayoutChoice } from "./LayoutSettings.js";
import type { OwnSourceLimits } from "./OwnSourceSettings.js";
import type { StorageLimits } from "./StorageSettings.js";
import type { AdminWidget, Manifest, PackageView, ServiceEntry, SettingField } from "./widget-admin-types.js";

export interface Draft {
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
  readonly sourceGroups: readonly string[];
  readonly sourceUsers: readonly string[];
  /** Own-source settings, for widgets whose manifest lets people add their own. */
  readonly ownSources: OwnSourceLimits | undefined;
  /** Its width and height on Home (null and "": what the manifest asks for). */
  readonly layout: LayoutChoice;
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

/** The services setting's own-source rules, if any. */
export function perUserOf(fields: readonly SettingField[]): { readonly kinds: readonly string[]; readonly max: number } | undefined {
  const field = fields.find((candidate) => candidate.type === "services");
  return field?.type === "services" ? field.perUser : undefined;
}

/** A widget's draft. A new one starts shown to `starters` (Administrators), so it isn't saved seen by nobody. */
export function draftFor(widget: AdminWidget | undefined, pkg: PackageView | undefined, starters: readonly string[] = []): Draft {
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
    services: Array.isArray(services) ? (services as ServiceEntry[]).map((entry) => ({ ...entry, secretId: (entry.secretId as string | undefined) ?? "" })) : [], allowGroups: widget?.allowGroups ?? [...starters], writeGroups: widget?.writeGroups ?? [],
    allowUsers: widget?.allowUsers ?? [], writeUsers: widget?.writeUsers ?? [],
    // A new widget starts at the manifest's recommendation per person, unlimited in total.
    storage: pkg?.manifest.storage === undefined ? undefined : { perUser: widget?.storagePerUser ?? pkg.manifest.storage.perUser, total: widget?.storageTotal ?? null },
    sourceGroups: widget?.sourceGroups ?? [], sourceUsers: widget?.sourceUsers ?? [],
    ownSources: perUserOf(fields) === undefined ? undefined : { max: widget?.personalMax ?? perUserOf(fields)?.max ?? 0, origins: (widget?.personalOrigins ?? []).join("\n") },
    layout: { width: widget?.width ?? null, maxHeight: widget?.maxHeight === null || widget?.maxHeight === undefined ? "" : String(widget.maxHeight) },
  };
}

/** Groups that see the widget: the ticked ones and every group inheriting from one of them (Guest only if ticked). */
export function groupsThatSee(groups: readonly GroupName[], allowed: readonly string[]): GroupName[] {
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

/** The Edit dialog's tabs, as the steps of adding a widget: Connect, Options, Who sees it, What each sees. */
export type EditorTab = "connect" | "options" | "access" | "filters";

/** The tab that shows the field at `path` (a path in the save request), given the services setting's key. */
export function tabOf(path: string, servicesKey: string | undefined): EditorTab {
  if (servicesKey !== undefined && path.startsWith(`settings.${servicesKey}`)) {
    return "connect";
  }
  return /^(allow|write|source)(Groups|Users)/.test(path) ? "access" : path.startsWith("rules") ? "filters" : "options";
}

/** Required fields left empty, as the server would report them (so both show the same way). */
export function missingFields(draft: Draft, servicesKey: string | undefined, manifest: Manifest | undefined): FieldIssue[] {
  const issues: FieldIssue[] = draft.title.trim() === "" ? [{ path: "title", code: "required" }] : [];
  draft.services.forEach((entry, index) => {
    const base = `settings.${servicesKey ?? ""}.${String(index)}`;
    const spec = manifest?.services[entry.kind]?.secret;
    if (entry.name.trim() === "") {
      issues.push({ path: `${base}.name`, code: "required" });
    }
    // A template's entry takes its address from the secret.
    if (spec?.type !== "template" && entry.url.trim() === "") {
      issues.push({ path: `${base}.url`, code: "required" });
    }
    // A service each person signs in to has no shared secret.
    if (entry.secretId === "" && manifest?.services[entry.kind]?.userSignIn !== true) {
      issues.push({ path: `${base}.secretId`, code: "required" });
    }
  });
  return issues;
}


/** Whether a widget can change data: write actions, or writing its shared storage. */
export function canChangeData(manifest: Manifest | undefined): boolean {
  return (manifest?.actions.some((action) => action.access === "write") ?? false) || manifest?.sharedStorage !== undefined;
}

/** Whether a widget has data filters or people views (what each group sees). */
export function hasDataFilters(manifest: Manifest | undefined): boolean {
  return manifest?.actions.some((action) => (action.filters?.length ?? 0) > 0 || action.people !== undefined) ?? false;
}

/**
 * Who sees the widget and who may change data, as a save sends it: changing data only for those who see it, never
 * Guest, and only if the widget can change anything; own sources only when the widget takes them.
 */
export function accessInput(draft: Draft, groups: readonly GroupName[], writes: boolean): Record<string, readonly string[]> {
  const notGuest = (id: string): boolean => groups.find((group) => group.id === id)?.key !== "guest";
  return {
    allowGroups: draft.allowGroups, allowUsers: draft.allowUsers,
    writeGroups: writes ? draft.writeGroups.filter((id) => draft.allowGroups.includes(id) && notGuest(id)) : [],
    writeUsers: writes ? draft.writeUsers.filter((id) => draft.allowUsers.includes(id)) : [],
    ...(draft.ownSources === undefined ? {} : { sourceGroups: draft.sourceGroups.filter(notGuest), sourceUsers: draft.sourceUsers }),
  };
}

/** Its room on Home, storage limits and own-source limits, as a save sends them. */
export function limitsInput(draft: Draft): Record<string, string | number | null | readonly string[]> {
  return {
    ...layoutInput(draft.layout),
    ...(draft.storage === undefined ? {} : { storagePerUser: draft.storage.perUser, storageTotal: draft.storage.total }),
    ...(draft.ownSources === undefined ? {} : { personalMax: draft.ownSources.max, personalOrigins: draft.ownSources.origins.split(/\s+/).filter((origin) => origin !== "") }),
  };
}
