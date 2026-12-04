/**
 * Purpose: Admin changes to the widgets on Home.
 * Responsibilities: Create, update (with optimistic concurrency), move and delete widgets; validate settings against
 *                   the package's manifest, including that each service entry's secret exists and may go to its
 *                   address; replace group rules (read only unless also given write, never for Guest); list the
 *                   scopes a widget offers (from its tag-source actions, one section per service entry, each
 *                   loading or failing on its own) and replace its scope rules, pruning rules for tags a service no
 *                   longer lists; test a service entry.
 * Public APIs: WidgetAdminService, AdminWidgetView, ScopeOption, ScopeSection
 * Dependencies: @nestjs/common, fractional-indexing, ../../db, ../../system/version-counter,
 *               ../../secrets/secret-store.service, ./widget-store, ./widget-packages.service, ./widget-manifest,
 *               ./outbound-call.service, ./scope-rule-store, ./scope-filter, ./service-http, ./service-credentials, ./service-sessions,
 *               ./widget-schemas
 * Notes: Every write takes the widgets-version row lock first, so positions are computed one at a time and open
 *        dashboards hear about it. Settings never hold secret values: service entries reference secrets by id.
 *        Pruning only touches a service whose tags were just listed: a service that didn't answer keeps its rules.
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
import { itemsOf, tagScope, untaggedScope, valueAt } from "./scope-filter.js";
import { ScopeRuleStore, type ScopeRuleView } from "./scope-rule-store.js";
import { credentialPlacement, type Credential } from "./service-credentials.js";
import { ServiceSessions } from "./service-sessions.js";
import { ServiceHttp } from "./service-http.js";
import { personalMaxOf, serviceEntriesOf, settingsSchemaFor, type WidgetSettings } from "./widget-manifest.js";
import { feedEvents, secretFeedUrl } from "./feed-request.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import type { WidgetCreate, WidgetUpdate } from "./widget-schemas.js";
import { WidgetStore, type WidgetRecord } from "./widget-store.js";

export interface AdminWidgetView extends WidgetRecord {
  readonly scopeRules: readonly ScopeRuleView[];
}

export interface ScopeOption {
  readonly scope: string;
  readonly label: string;
}

/** One service entry's filter: its options, or why its tags couldn't be listed. */
export interface ScopeSection {
  readonly entryId: string;
  /** The service entry's name. */
  readonly section: string;
  readonly options: readonly ScopeOption[];
  /** Set when the service's tags couldn't be listed; options is then empty. */
  readonly error?: string;
}

export interface ScopeRulesSaved {
  readonly kept: number;
  readonly pruned: number;
}

/** The service entry a scope belongs to (scopes are "<entryId>:..."). */
function entryOf(scope: string): string {
  const at = scope.indexOf(":");
  return at < 0 ? scope : scope.slice(0, at);
}

export const serviceTestSchema = z.object({ type: z.string().min(1).max(64), kind: z.string().min(1).max(40), url: z.string().max(2000), secretId: z.uuid().optional() }).strict();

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
    @Inject(ServiceHttp) private readonly http: ServiceHttp,
    @Inject(ServiceSessions) private readonly sessions: ServiceSessions,
  ) {}

  public async list(): Promise<AdminWidgetView[]> {
    const widgets = await this.store.all();
    return Promise.all(widgets.map(async (widget) => ({ ...widget, scopeRules: await this.scopeRules.rulesFor(widget.id) })));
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
   * The scopes this widget offers: for each service entry with a tag filter, "No tag" and each of its tags. A service
   * that can't list its tags gets a section with the error (already safe to show) instead of failing the others.
   */
  public async scopes(id: string, principal: Principal): Promise<ScopeSection[]> {
    return this.scopeSections(await this.store.get(id), principal);
  }

  /**
   * Replaces the widget's scope rules. Rules for a service entry whose tags were just listed are kept only for scopes
   * it still offers (a deleted tag's rule is dropped); rules for an entry that couldn't be listed are kept as sent, so
   * an offline service doesn't lose them; rules for entries the widget no longer has are dropped.
   */
  public async setScopeRules(id: string, rules: readonly ScopeRuleView[], principal: Principal): Promise<ScopeRulesSaved> {
    const sections = await this.scopeSections(await this.store.get(id), principal);
    const byEntry = new Map(sections.map((section) => [section.entryId, section]));
    const kept = rules.filter((rule) => {
      const section = byEntry.get(entryOf(rule.scope));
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
    const done = new Set<string>();
    for (const action of manifest.actions) {
      const filter = action.scope;
      if (filter === undefined) {
        continue;
      }
      for (const entry of entries.filter((candidate) => candidate.kind === action.service)) {
        // Scopes are named per entry ("<entryId>:tag:<id>"), so an entry has one tag source: the first filter naming it.
        if (done.has(entry.id)) {
          continue;
        }
        done.add(entry.id);
        let tags: unknown;
        try {
          tags = await this.outbound.call("configure", principal, widget, filter.tagSource.action, entry.id, {});
        } catch (error: unknown) {
          if (!(error instanceof AppError)) {
            throw error;
          }
          sections.push({ entryId: entry.id, section: entry.name, options: [], error: error.message });
          continue;
        }
        const options: ScopeOption[] = filter.untagged ? [{ scope: untaggedScope(entry.id), label: "No tag" }] : [];
        const list = itemsOf(tags, filter.tagSource.listPath);
        for (const tag of Array.isArray(list) ? list : []) {
          const tagId = valueAt(tag, filter.tagSource.idField);
          const label = valueAt(tag, filter.tagSource.labelField);
          if (typeof tagId === "number" || typeof tagId === "string") {
            options.push({ scope: tagScope(entry.id, tagId), label: typeof label === "string" && label !== "" ? label : String(tagId) });
          }
        }
        sections.push({ entryId: entry.id, section: entry.name, options });
      }
    }
    return sections;
  }

  /** Tries a service entry (saved or not) with its secret: only the outcome is returned. */
  public async testService(input: z.infer<typeof serviceTestSchema>): Promise<{ readonly ok: true }> {
    const manifest = this.packages.manifest(input.type);
    const kind = manifest.services[input.kind];
    if (kind === undefined) {
      throw new InvalidInputError("This widget has no such kind of service.");
    }
    const entry = WidgetAdminService.entrySchema.parse({ url: input.url });
    if (kind.secret.type !== "address" && kind.testPath === undefined) {
      throw new InvalidInputError("This kind of service has no test.");
    }
    const credential: Credential = kind.secret.type === "none" ? { type: "none" }
      : input.secretId === undefined ? WidgetAdminService.noSecret()
        : await this.secrets.credentialFor(input.secretId, entry.url, kind.secret.type);
    if (credential.type === "address") {
      // A feed: fetch it and check it parses.
      feedEvents(await this.http.requestText({ service: kind.label, url: secretFeedUrl(credential.address, entry.url, kind.label), accept: "text/calendar" }), kind.label, new URLSearchParams());
      return { ok: true };
    }
    const placement = credentialPlacement(kind.secret, credential, kind.label);
    await this.sessions.run(`${entry.url}#${input.secretId ?? "none"}`, kind.secret, credential, entry.url, kind.label, async (session) =>
      this.http.requestJson({ service: kind.label, method: "GET", baseUrl: entry.url, path: kind.testPath ?? "/", query: new URLSearchParams(placement.query), headers: { ...placement.headers, ...session } }));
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

  private async validSettings(type: string, raw: unknown): Promise<WidgetSettings> {
    const manifest = this.packages.manifest(type);
    const settings = parseInput(settingsSchemaFor(manifest), raw, ["settings"]);
    for (const entry of serviceEntriesOf(manifest, settings)) {
      const kind = manifest.services[entry.kind];
      if (kind !== undefined && kind.secret.type !== "none" && entry.secretId !== undefined) {
        await this.secrets.assertUsable(entry.secretId, entry.url, kind.secret.type);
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
