/**
 * Purpose: One-time adjustments to stored data when a release changes what existing rows mean.
 * Responsibilities: Run each upgrade once per database (claimed in calomir_system_state, so only one instance
 *                   runs it), in order, at start-up after migrations.
 * Public APIs: DataUpgrades
 * Dependencies: @mikro-orm/core, ../db/entities, ./system-state-store, ../permissions/permission-catalog, ../themes/appearance-settings,
 *               ../secrets/secret-schemas, ../widgets/host/widget-manifest (legacyManifestSchema: upgrades also read packages that no longer load)
 * Notes: Schema changes belong in migrations; these only fix up data. Each upgrade must be safe on an empty
 *        (new) database.
 */
import { randomUUID } from "node:crypto";
import type { EntityManager } from "@mikro-orm/core";
import type { AbstractSqlDriver } from "@mikro-orm/sql";
import { Group, GroupPermission, MenuItem, Secret, SystemState, Widget, WidgetPackage, WidgetPersonalSource } from "../db/entities/index.js";
import { BRANDING_KEY } from "../themes/appearance-settings.js";
import { Permissions } from "../permissions/permission-catalog.js";
import { baseAddressOf, MAX_ADDRESSES, originOf } from "../secrets/secret-schemas.js";
import { legacyManifestSchema, serviceEntriesOf, serviceSlugOf, type WidgetSettings } from "../widgets/host/widget-manifest.js";
import { SystemStateStore } from "./system-state-store.js";

type Em = EntityManager<AbstractSqlDriver>;

interface DataUpgrade {
  readonly key: string;
  run(em: Em): Promise<void>;
}

const OLD_GUEST_DESCRIPTION = "Everyone, signed in or not. Signed-in users inherit it too.";
export const GUEST_DESCRIPTION = "Signed-out visitors only. Signed-in users never get Guest's permissions.";

const UPGRADES: readonly DataUpgrade[] = [
  {
    // users.manage used to include resetting passwords; that is now users.manage.passwords, granted with it.
    key: "upgrade.2026-11.usersManagePasswords",
    async run(em): Promise<void> {
      for (const grant of await em.find(GroupPermission, { permission: Permissions.usersManage })) {
        if ((await em.count(GroupPermission, { group: grant.group, permission: Permissions.usersManagePasswords })) === 0) {
          await em.insert(GroupPermission, { id: randomUUID(), group: grant.group, permission: Permissions.usersManagePasswords });
        }
      }
    },
  },
  {
    // Guest stopped applying to signed-in users; fix its built-in description unless an admin changed it.
    key: "upgrade.2026-11.guestDescription",
    async run(em): Promise<void> {
      await em.nativeUpdate(Group, { key: "guest", description: OLD_GUEST_DESCRIPTION }, { description: GUEST_DESCRIPTION });
    },
  },
  {
    // Secrets got a type. They all start as keys; those used where a service takes a private address (calendar feeds)
    // become addresses. Logins are new, so none existed.
    key: "upgrade.2026-12.secretTypes",
    async run(em): Promise<void> {
      const manifests = new Map((await em.find(WidgetPackage, {})).flatMap((row) => {
        const parsed = legacyManifestSchema.safeParse(row.manifest);
        return parsed.success ? [[row.id, parsed.data] as const] : [];
      }));
      const addresses = new Set<string>();
      for (const widget of await em.find(Widget, {})) {
        const manifest = manifests.get(widget.type);
        if (manifest === undefined) {
          continue;
        }
        for (const entry of serviceEntriesOf(manifest, widget.settings as WidgetSettings)) {
          // (A private address is read as a template now.)
          if (manifest.services[entry.kind]?.secret.type === "template" && typeof entry.secretId === "string") {
            addresses.add(entry.secretId);
          }
        }
      }
      if (addresses.size > 0) {
        await em.nativeUpdate(Secret, { id: { $in: [...addresses] } }, { type: "address" });
      }
    },
  },
  {
    // A service's address used to need only to be on one of its secret's origins; now it must be one of the secret's
    // listed addresses. Each address already in use under a listed origin is added to its secret, so nothing breaks.
    key: "upgrade.2026-12.secretAddresses",
    async run(em): Promise<void> {
      const manifests = new Map((await em.find(WidgetPackage, {})).flatMap((row) => {
        const parsed = legacyManifestSchema.safeParse(row.manifest);
        return parsed.success ? [[row.id, parsed.data] as const] : [];
      }));
      const secrets = new Map((await em.find(Secret, {})).map((secret) => [secret.id, secret] as const));
      for (const widget of await em.find(Widget, {})) {
        const manifest = manifests.get(widget.type);
        for (const entry of manifest === undefined ? [] : serviceEntriesOf(manifest, widget.settings as WidgetSettings)) {
          const secret = typeof entry.secretId === "string" ? secrets.get(entry.secretId) : undefined;
          if (secret === undefined || secret.type === "address" || manifest?.services[entry.kind]?.secret.type === "template") {
            continue;
          }
          let address: string;
          try {
            address = baseAddressOf(entry.url);
          } catch {
            continue;
          }
          if (!secret.allowedOrigins.includes(address) && secret.allowedOrigins.includes(originOf(address)) && secret.allowedOrigins.length < MAX_ADDRESSES) {
            secret.allowedOrigins = [...secret.allowedOrigins, address];
          }
        }
      }
      await em.flush();
    },
  },
  {
    // Custom icons became custom-<name> (icon-resolver 0.4), like every other icon prefix; custom:<name> no longer
    // resolves. Menu entries and the branding logo that use the old form are rewritten.
    key: "upgrade.2026-12.customIconDash",
    async run(em): Promise<void> {
      const renamed = (icon: string): string => icon.replace(/^\s*custom:/i, "custom-");
      for (const entry of await em.find(MenuItem, { icon: { $like: "custom:%" } })) {
        entry.icon = renamed(entry.icon ?? "");
      }
      const branding = await em.findOne(SystemState, { key: BRANDING_KEY });
      const value = branding?.value;
      if (branding !== null && typeof value === "object" && value !== null && "logo" in value && typeof value.logo === "string" && /^\s*custom:/i.test(value.logo)) {
        branding.value = { ...value, logo: renamed(value.logo) };
      }
      await em.flush();
    },
  },
  {
    // Secrets became pairs of a service and a type, and private addresses became templates (with no fields: their
    // stored value, the address, is read as such). Each secret takes the service of the entries that use it, when
    // they agree; one used nowhere, or for several services, keeps none and fits any service of its type.
    key: "upgrade.2026-12.secretPairs",
    async run(em): Promise<void> {
      await em.nativeUpdate(Secret, { type: "address" }, { type: "template" });
      await em.nativeUpdate(WidgetPersonalSource, { secretType: "address" }, { secretType: "template" });
      const manifests = new Map((await em.find(WidgetPackage, {})).flatMap((row) => {
        const parsed = legacyManifestSchema.safeParse(row.manifest);
        return parsed.success ? [[row.id, parsed.data] as const] : [];
      }));
      const services = new Map<string, Set<string>>();
      for (const widget of await em.find(Widget, {})) {
        const manifest = manifests.get(widget.type);
        for (const entry of manifest === undefined ? [] : serviceEntriesOf(manifest, widget.settings as WidgetSettings)) {
          const kind = manifest?.services[entry.kind];
          if (kind !== undefined && typeof entry.secretId === "string") {
            services.set(entry.secretId, new Set([...(services.get(entry.secretId) ?? []), serviceSlugOf(entry.kind, kind)]));
          }
        }
      }
      for (const [id, used] of services) {
        const [only] = [...used];
        if (used.size === 1 && only !== undefined) {
          await em.nativeUpdate(Secret, { id }, { service: only });
        }
      }
    },
  },
];

export class DataUpgrades {
  private readonly state = new SystemStateStore();

  public async run(em: Em): Promise<void> {
    for (const upgrade of UPGRADES) {
      // Check first, so a normal restart never trips the unique key (which would abort a Postgres transaction).
      if ((await em.count(SystemState, { key: upgrade.key })) > 0) {
        continue;
      }
      await em.transactional(async (tx) => {
        if (await this.state.claim(tx, upgrade.key, new Date().toISOString())) {
          await upgrade.run(tx);
        }
      });
    }
  }
}
