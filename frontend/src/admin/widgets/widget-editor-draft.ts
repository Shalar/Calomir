/**
 * Purpose: The widget editor's draft: what the dialog edits, and the checks it makes before saving.
 * Responsibilities: Build a draft from a widget and its package (settings with defaults, services, access, storage and
 *                   own-source limits); list the groups that see a widget (inheritance); say which tab shows a field;
 *                   find required fields left empty, as the server would report them.
 * Public APIs: Draft, draftFor, perUserOf, groupsThatSee, EditorTab, tabOf, missingFields
 * Dependencies: ../../api/field-issues, ../../app/types, ./OwnSourceSettings, ./ServiceEntryEditor, ./StorageSettings,
 *               ./widget-admin-types
 * Notes: Pure helpers for WidgetEditor; the server stays the authority on every check.
 */
import type { FieldIssue } from "../../api/field-issues.js";
import type { GroupName } from "../../app/types.js";
import type { OwnSourceLimits } from "./OwnSourceSettings.js";
import { newSecretIssues, type NewSecret } from "./ServiceEntryEditor.js";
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

export function draftFor(widget: AdminWidget | undefined, pkg: PackageView | undefined): Draft {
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
    sourceGroups: widget?.sourceGroups ?? [], sourceUsers: widget?.sourceUsers ?? [],
    ownSources: perUserOf(fields) === undefined ? undefined : { max: widget?.personalMax ?? perUserOf(fields)?.max ?? 0, origins: (widget?.personalOrigins ?? []).join("\n") },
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

export type EditorTab = "setup" | "access" | "filters";

/** The tab that shows the field at `path` (a path in the save request). */
export function tabOf(path: string): EditorTab {
 return /^(allow|write)(Groups|Users)/.test(path) ? "access" : path.startsWith("rules") ? "filters" : "setup";
}

/** Required fields left empty, as the server would report them (so both show the same way). */
export function missingFields(draft: Draft, servicesKey: string | undefined, manifest: Manifest | undefined, creating: Readonly<Record<string, NewSecret>>): FieldIssue[] {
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

