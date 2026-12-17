/**
 * Purpose: Admin changes to the widgets on Home.
 * Responsibilities: Create, update (with optimistic concurrency), move and delete widgets; validate settings against
 *                   the package's manifest, including that each service entry's secret exists and may go to its
 *                   address; replace group rules (read only unless also given write, never for Guest); list the
 *                   choices its data filters offer (one section per service entry and filter, each loading or
 *                   failing on its own) and its people views (with the accounts to link people to) and replace its data filter rules, pruning rules for choices a service no
 *                   longer offers; test a service entry.
 * Public APIs: WidgetAdminService, AdminWidgetView, ScopeOption, ScopeSection
 * Dependencies: @nestjs/common, fractional-indexing, ../../db, ../../system/version-counter,
 *               ../../secrets/secret-store.service, ./widget-store, ./widget-packages.service, ./widget-manifest,
 *               ./outbound-call.service, ./scope-rule-store, ./data-filters, ./people-views, ./service-tester,
 *               ./widget-schemas
 * Notes: Every write takes the widgets-version row lock first, so positions are computed one at a time and open
 *        dashboards hear about it. Settings never hold secret values: service entries reference secrets by id.
 *        Pruning only touches a filter whose choices were just listed: a service that didn't answer keeps its rules.
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { DatabaseHandle, type Em } from "../../db/database-handle.js";
import { Group, User, Widget, WidgetGroup, WidgetUser } from "../../db/entities/index.js";
import { AppError, InvalidInputError, NotFoundError, StaleWriteError } from "../../errors/app-errors.js";
import type { Principal } from "../../permissions/principal.js";
import { SecretStoreService } from "../../secrets/secret-store.service.js";
import { BUILTIN_GROUP_KEYS } from "../../system/builtin-groups.js";
import { VersionCounter, VersionKeys } from "../../system/version-counter.js";
import { parseInput } from "../../validation/parse-input.js";
import { OutboundCallService } from "./outbound-call.service.js";
import { filterOptions, sectionKey, sectionOf, type DataFilter, type FilterOption } from "./data-filters.js";
import { PEOPLE_SECTION, PEOPLE_VIEWS, viewScope, type PeopleSpec } from "./people-views.js";
import { ScopeRuleStore, type ScopeRuleView } from "./scope-rule-store.js";
import { personalMaxOf, serviceEntriesOf, serviceSlugOf, settingsSchemaFor, type WidgetSettings } from "./widget-manifest.js";
import { safeDefaults, ServiceTester, testServicePlan } from "./service-tester.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import type { WidgetCreate, WidgetUpdate } from "./widget-schemas.js";
import { UserSignInsService } from "./user-sign-ins.service.js";
import { WidgetStore, type WidgetRecord } from "./widget-store.js";

export interface AdminWidgetView extends WidgetRecord {
  readonly scopeRules: readonly ScopeRuleView[];
  /** How many people are signed in to each service entry they sign in to themselves, by entry id. */
  readonly signIns: Readonly<Record<string, number>>;
}

export type ScopeOption = FilterOption;

/** One data filter of one service entry: its choices, or why they couldn't be listed. */
export interface ScopeSection {
  /** "<entryId>:<filter>": the rules it holds start with it. */
  readonly key: string;
  readonly entryId: string;
  /** The service entry's name. */
  readonly section: string;
  readonly filter: string;
  /** The filter's name from the manifest ("Categories"). */
  readonly label: string;
  readonly options: readonly ScopeOption[];
  /** Set when the choices couldn't be listed; options is then empty. */
  readonly error?: string;
  /** "people": the service's people views (options are the views, one per group); absent for a data filter. */
  readonly kind?: "people";
  /** People views only: the service's accounts to link people to, when the widget lists them. */
  readonly accounts?: readonly { readonly id: string; readonly label: string }[];
  /** People views only: why the accounts couldn't be listed (they can still be typed). */
  readonly accountsError?: string;
  /** People views only: the accounts say their email, so people can be linked by it. */
  readonly emailMatch?: boolean;
}

export interface ScopeRulesSaved {
  readonly kept: number;
  readonly pruned: number;
}

export const serviceTestSchema = z.object({ type: z.string().min(1).max(64), kind: z.string().min(1).max(40), url: z.string().max(2000), secretId: z.uuid().optional(), choice: z.string().min(1).max(500).optional() }).strict();

@Injectable()
export class WidgetAdminService {
  private readonly version = new VersionCounter(VersionKeys.widgets);

  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(WidgetStore) private readonly store: WidgetStore,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(ScopeRuleStore) private readonly scopeRules: ScopeRuleStore,
    @Inject(OutboundCallService) private readonly outbound: OutboundCallService,
    @Inject(SecretStoreService) private readonly secrets: SecretStoreService,
    @Inject(ServiceTester) private readonly tester: ServiceTester,
    @Inject(UserSignInsService) private readonly signIns: UserSignInsService,
  ) {}

  public async list(): Promise<AdminWidgetView[]> {
    const widgets = await this.store.all();
    const signIns = await this.signIns.counts();
    return Promise.all(widgets.map(async (widget) => ({ ...widget, scopeRules: await this.scopeRules.rulesFor(widget.id), signIns: signIns.get(widget.id) ?? {} })));
  }

  public async create(input: WidgetCreate): Promise<string> {
    const settings = await this.validSettings(input.type, input.settings);
    const manifest = this.packages.manifest(input.type);
    const storage = manifest.storage;
    WidgetAdminService.checkStorageCaps(storage !== undefined, input);
    WidgetAdminService.checkPersonal(personalMaxOf(manifest), input);
    const id = randomUUID();
    await this.write(async (em) => {
      const last = (await this.store.all(em)).at(-1);
      const now = new Date();
      await em.insert(Widget, {
        id, type: input.type, title: input.title, enabled: input.enabled ?? true, position: generateKeyBetween(last?.position ?? null, null),
        settings, version: 1, createdAt: now, updatedAt: now,
        // A widget with storage starts at the manifest's recommendation per user, unlimited in total.
        storagePerUser: storage === undefined ? null : (input.storagePerUser ?? storage.perUser),
        storageTotal: storage === undefined ? null : (input.storageTotal ?? null),
        personalMax: input.personalMax ?? null, personalOrigins: input.personalOrigins ?? [],
        width: input.width ?? null, maxHeight: input.maxHeight ?? null,
      });
      await WidgetAdminService.replaceGroups(em, id, input.allowGroups, input.writeGroups, input.sourceGroups);
      await WidgetAdminService.replaceUsers(em, id, input.allowUsers, input.writeUsers, input.sourceUsers);
    });
    return id;
  }

  public async update(id: string, input: WidgetUpdate): Promise<void> {
    // Validate before the transaction: the checks read on their own connection, which SQLite would make wait for it.
    const before = await this.store.get(id);
    const settings = input.settings === undefined ? undefined : await this.validSettings(before.type, input.settings);
    WidgetAdminService.checkStorageCaps(this.packages.manifest(before.type).storage !== undefined, input);
    WidgetAdminService.checkPersonal(personalMaxOf(this.packages.manifest(before.type)), input);
    await this.write(async (em) => {
      const widget = await this.requireCurrent(em, id, input.version);
      await em.nativeUpdate(Widget, { id }, {
        ...(input.title === undefined ? {} : { title: input.title }),
        ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        ...(settings === undefined ? {} : { settings }),
        ...(input.storagePerUser === undefined ? {} : { storagePerUser: input.storagePerUser }),
        ...(input.storageTotal === undefined ? {} : { storageTotal: input.storageTotal }),
        ...(input.personalMax === undefined ? {} : { personalMax: input.personalMax }),
        ...(input.personalOrigins === undefined ? {} : { personalOrigins: input.personalOrigins }),
        ...(input.width === undefined ? {} : { width: input.width }),
        ...(input.maxHeight === undefined ? {} : { maxHeight: input.maxHeight }),
        version: widget.version + 1,
        updatedAt: new Date(),
      });
      if (input.allowGroups !== undefined || input.writeGroups !== undefined || input.sourceGroups !== undefined) {
        const current = await this.store.get(id, em);
        await WidgetAdminService.replaceGroups(em, id, input.allowGroups ?? current.allowGroups, input.writeGroups ?? current.writeGroups, input.sourceGroups ?? current.sourceGroups);
      }
      if (input.allowUsers !== undefined || input.writeUsers !== undefined || input.sourceUsers !== undefined) {
        const current = await this.store.get(id, em);
        await WidgetAdminService.replaceUsers(em, id, input.allowUsers ?? current.allowUsers, input.writeUsers ?? current.writeUsers, input.sourceUsers ?? current.sourceUsers);
      }
    });
    if (settings !== undefined) {
      // People's own sign-ins never follow an entry to a new address: those are erased (and removed entries' go).
      const manifest = this.packages.manifest(before.type);
      const addresses = (raw: unknown): Map<string, string> => {
        const parsed = settingsSchemaFor(manifest).safeParse(raw);
        return new Map(parsed.success ? serviceEntriesOf(manifest, parsed.data).map((entry) => [entry.id, entry.url]) : []);
      };
      await this.signIns.entriesChanged(id, addresses(before.settings), addresses(settings));
    }
  }

  public async move(id: string, afterId: string | null): Promise<void> {
    await this.write(async (em) => {
      const all = await this.store.all(em);
      if (!all.some((widget) => widget.id === id)) {
        throw new NotFoundError("Widget not found.");
      }
      const others = all.filter((widget) => widget.id !== id);
      const index = afterId === null ? -1 : others.findIndex((widget) => widget.id === afterId);
      if (afterId !== null && index === -1) {
        throw new StaleWriteError("The widgets changed while you were moving this one.", all);
      }
      const position = generateKeyBetween(others[index]?.position ?? null, others[index + 1]?.position ?? null);
      await em.nativeUpdate(Widget, { id }, { position, updatedAt: new Date() });
    });
  }

  public async delete(id: string): Promise<void> {
    await this.write(async (em) => {
      if ((await em.nativeDelete(Widget, { id })) === 0) {
        throw new NotFoundError("Widget not found.");
      }
    });
  }

  /**
   * The choices this widget's data filters offer, per service entry and filter: "All", "None" (if offered) and each
   * value. A filter whose choices can't be listed gets its section with the error (already safe to show) instead of
   * failing the others.
   */
  /** The size of a widget's shared storage, from its package's manifest (none: it has no shared storage). */
  public async sharedStorageSize(id: string): Promise<number> {
    const manifest = await this.packages.approvedManifest((await this.store.get(id)).type);
    if (manifest.sharedStorage === undefined) {
      throw new InvalidInputError("This widget has no shared storage.");
    }
    return manifest.sharedStorage.size;
  }

  public async scopes(id: string, principal: Principal): Promise<ScopeSection[]> {
    return this.scopeSections(await this.store.get(id), principal);
  }

  /**
   * Replaces the widget's data filter rules. Rules for a filter whose choices were just listed are kept only for
   * choices it still offers (a deleted tag's rule is dropped); rules for one that couldn't be listed are kept as sent,
   * so an offline service doesn't lose them; rules for filters or entries the widget no longer has are dropped.
   */
  public async setScopeRules(id: string, rules: readonly ScopeRuleView[], principal: Principal): Promise<ScopeRulesSaved> {
    const sections = await this.scopeSections(await this.store.get(id), principal);
    const byKey = new Map(sections.map((section) => [section.key, section]));
    const kept = rules.filter((rule) => {
      const at = sectionOf(rule.scope);
      const section = at === undefined ? undefined : byKey.get(at);
      return section !== undefined && (section.error !== undefined || section.options.some((option) => option.scope === rule.scope));
    });
    await this.write(async (em) => {
      await this.scopeRules.replace(em, id, kept);
    });
    return { kept: kept.length, pruned: rules.length - kept.length };
  }

  private async scopeSections(widget: WidgetRecord, principal: Principal): Promise<ScopeSection[]> {
    const manifest = await this.packages.approvedManifest(widget.type);
    const entries = serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget));
    const sections: ScopeSection[] = [];
    for (const entry of entries) {
      // Actions of one service that declare the same filter share its rules (the manifest makes their choices match).
      const filters = new Map<string, { readonly action: (typeof manifest.actions)[number]; readonly filter: DataFilter }>();
      for (const action of manifest.actions.filter((candidate) => candidate.service === entry.kind)) {
        for (const filter of action.filters ?? []) {
          if (!filters.has(filter.name)) {
            filters.set(filter.name, { action, filter });
          }
        }
      }
      for (const { action, filter } of filters.values()) {
        const base = { key: sectionKey(entry.id, filter.name), entryId: entry.id, section: entry.name, filter: filter.name, label: filter.label };
        let answer: unknown;
        try {
          const options = filter.options;
          answer = "fixed" in options ? undefined
            : "fromItems" in options ? await this.outbound.call("configure", principal, widget, action.name, entry.id, { query: safeDefaults(action.query) })
            : await this.outbound.call("configure", principal, widget, options.action, entry.id, { query: safeDefaults(manifest.actions.find((candidate) => candidate.name === options.action)?.query ?? {}) });
        } catch (error: unknown) {
          if (!(error instanceof AppError)) {
            throw error;
          }
          sections.push({ ...base, options: [], error: error.message });
          continue;
        }
        sections.push({ ...base, options: filterOptions(filter, entry.id, answer) });
      }
      const people = manifest.actions.filter((candidate) => candidate.service === entry.kind).flatMap((action) => action.people ?? []);
      if (people.length > 0) {
        sections.push(await this.peopleSection(widget, principal, entry, people));
      }
    }
    return sections;
  }

  /** A service's people views ("Anonymous", "Self and anonymous", "Everything") and the accounts to link people to. */
  private async peopleSection(widget: WidgetRecord, principal: Principal, entry: { readonly id: string; readonly name: string }, people: readonly PeopleSpec[]): Promise<ScopeSection> {
    const base = {
      key: sectionKey(entry.id, PEOPLE_SECTION), entryId: entry.id, section: entry.name, filter: PEOPLE_SECTION, label: "People", kind: "people" as const,
      options: PEOPLE_VIEWS.map((view) => ({ scope: viewScope(entry.id, view), label: view })),
    };
    const source = people.find((spec) => spec.accounts !== undefined)?.accounts;
    if (source === undefined) {
      return base;
    }
    const emailMatch = people.some((spec) => spec.accounts?.email !== undefined) ? { emailMatch: true } : {};
    try {
      const answer = await this.outbound.call("configure", principal, widget, source.action, entry.id, {});
      const accounts = filterOptions({ name: "account", label: "", value: "id", unset: false, options: { action: source.action, items: source.items, id: source.id, label: source.label } }, entry.id, answer)
        .filter((option) => option.kind === undefined).map((option) => ({ id: option.scope.slice(`${entry.id}:account:`.length), label: option.label }));
      return { ...base, ...emailMatch, accounts };
    } catch (error: unknown) {
      if (!(error instanceof AppError)) {
        throw error;
      }
      return { ...base, ...emailMatch, accountsError: error.message };
    }
  }

  /** Tries a service entry (saved or not) with its secret: only the outcome is returned. */
  public async testService(input: z.infer<typeof serviceTestSchema>): Promise<{ readonly ok: true }> {
    const manifest = this.packages.manifest(input.type);
    const kind = manifest.services[input.kind];
    if (kind === undefined) {
      throw new InvalidInputError("This widget has no such kind of service.");
    }
    const entry = WidgetAdminService.entrySchema.parse({ url: input.url });
    if (kind.userSignIn === true) {
      // Each person signs in themselves: all an admin can check is that the address answers.
      await this.tester.reachable(entry.url, kind.label);
      return { ok: true };
    }
    if (testServicePlan(manifest, input.kind) === undefined) {
      throw new InvalidInputError("This kind of service has no test.");
    }
    const secretId = input.secretId ?? WidgetAdminService.noSecret();
    const credential = await this.secrets.credentialFor(secretId, entry.url, { type: kind.secret.type, service: serviceSlugOf(input.kind, kind), choice: input.choice });
    // The same test a new secret must pass (service-tester.ts).
    await this.tester.test(manifest, input.kind, entry.url, credential, `${entry.url}#${secretId}${input.choice === undefined ? "" : `#${input.choice}`}`);
    return { ok: true };
  }

  /** Own-source settings only for widgets whose manifest allows them, and never above its maximum. */
  private static checkPersonal(manifestMax: number | undefined, input: { readonly personalMax?: number | null | undefined; readonly personalOrigins?: readonly string[] | undefined; readonly sourceGroups?: readonly string[] | undefined; readonly sourceUsers?: readonly string[] | undefined }): void {
    const asked = input.personalMax !== undefined || input.personalOrigins !== undefined || (input.sourceGroups?.length ?? 0) > 0 || (input.sourceUsers?.length ?? 0) > 0;
    if (manifestMax === undefined && asked) {
      throw new InvalidInputError("This widget doesn't let people add sources of their own.", [], [{ path: "personalMax", code: "invalid" }]);
    }
    if (manifestMax !== undefined && input.personalMax !== undefined && input.personalMax !== null && input.personalMax > manifestMax) {
      throw new InvalidInputError(`This widget allows at most ${String(manifestMax)} sources per person.`, [], [{ path: "personalMax", code: "too_big", limit: manifestMax }]);
    }
  }

  /** Storage caps only for widgets whose manifest declares storage. Lowering them never deletes anything. */
  private static checkStorageCaps(hasStorage: boolean, input: { readonly storagePerUser?: number | undefined; readonly storageTotal?: number | null | undefined }): void {
    if (!hasStorage && (input.storagePerUser !== undefined || input.storageTotal !== undefined)) {
      throw new InvalidInputError("This widget has no storage to set limits for.", [], [{ path: "storagePerUser", code: "invalid" }]);
    }
  }

  private static noSecret(): never {
    throw new InvalidInputError("Choose the secret to use with this service.", [], [{ path: "secretId", code: "required" }]);
  }

  private static readonly entrySchema = z.object({ url: z.url({ protocol: /^https?$/ }).transform((value) => value.replace(/\/+$/, "")) });

  /** A service entry's address (http or https, no trailing slash), or a field error on "address". */
  public static entryAddress(url: string): string {
    const parsed = WidgetAdminService.entrySchema.safeParse({ url });
    if (!parsed.success) {
      throw new InvalidInputError("Enter an http:// or https:// address.", [], [{ path: "address", code: "invalid_url" }]);
    }
    return parsed.data.url;
  }

  private async validSettings(type: string, raw: unknown): Promise<WidgetSettings> {
    const manifest = this.packages.manifest(type);
    const settings = parseInput(settingsSchemaFor(manifest), raw, ["settings"]);
    for (const entry of serviceEntriesOf(manifest, settings)) {
      const kind = manifest.services[entry.kind];
      if (kind !== undefined && kind.userSignIn !== true) {
        await this.secrets.assertUsable(entry.secretId ?? WidgetAdminService.noSecret(), entry.url, { type: kind.secret.type, service: serviceSlugOf(entry.kind, kind), choice: entry.choice });
      }
    }
    return settings;
  }

  private async write(work: (em: Em) => Promise<void>): Promise<void> {
    await this.database.fork().transactional(async (em) => {
      await this.version.bumpLocked(em);
      await work(em);
    });
  }

  private async requireCurrent(em: Em, id: string, version: number): Promise<Widget> {
    const widget = await em.findOne(Widget, { id });
    if (widget === null) {
      throw new NotFoundError("Widget not found.");
    }
    if (widget.version !== version) {
      throw new StaleWriteError("Someone else changed this widget. The current widgets are attached.", await this.store.all(em));
    }
    return widget;
  }

  /** Individual users, like groups: read-only unless also listed in `write`; own sources only if listed in `sources`. */
  private static async replaceUsers(em: Em, widgetId: string, allow: readonly string[], write: readonly string[], sources: readonly string[]): Promise<void> {
    const allowSet = new Set([...allow, ...write, ...sources]);
    const writeSet = new Set(write);
    const sourceSet = new Set(sources);
    const wanted = [...allowSet];
    if (wanted.length > 0 && (await em.count(User, { id: { $in: wanted } })) !== wanted.length) {
      throw new NotFoundError("A selected person doesn't exist.");
    }
    await em.nativeDelete(WidgetUser, { widget: widgetId });
    for (const user of allowSet) {
      await em.insert(WidgetUser, { id: randomUUID(), widget: widgetId, user, rule: writeSet.has(user) ? "write" : "allow", sources: sourceSet.has(user) });
    }
  }

  /**
   * Allowed groups get read-only access unless also listed in `write`, and may add their own sources only if listed
   * in `sources`. Guest can be given neither.
   */
  private static async replaceGroups(em: Em, widgetId: string, allow: readonly string[], write: readonly string[], sources: readonly string[]): Promise<void> {
    const allowSet = new Set([...allow, ...write, ...sources]);
    const writeSet = new Set(write);
    const sourceSet = new Set(sources);
    const wanted = [...allowSet];
    if (wanted.length > 0 && (await em.count(Group, { id: { $in: wanted } })) !== wanted.length) {
      throw new NotFoundError("A selected group doesn't exist.");
    }
    if (writeSet.size > 0 && (await em.count(Group, { id: { $in: [...writeSet] }, key: BUILTIN_GROUP_KEYS.guest })) > 0) {
      throw new InvalidInputError("Visitors (Guest) can only look: they can't be allowed to change data.");
    }
    if (sourceSet.size > 0 && (await em.count(Group, { id: { $in: [...sourceSet] }, key: BUILTIN_GROUP_KEYS.guest })) > 0) {
      throw new InvalidInputError("Visitors (Guest) can't add sources of their own.");
    }
    await em.nativeDelete(WidgetGroup, { widget: widgetId });
    for (const group of allowSet) {
      await em.insert(WidgetGroup, { id: randomUUID(), widget: widgetId, group, rule: writeSet.has(group) ? "write" : "allow", sources: sourceSet.has(group) });
    }
  }
}
