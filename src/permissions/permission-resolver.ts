/**
 * Purpose: Computes effective permissions through the group graph, with a cache.
 * Responsibilities: Collect a principal's direct groups (a user's memberships, or only the guest group
 *                   for a signed-out visitor),
 *                   expand them through inheritance edges, union the grants, and cache the result until
 *                   the authz version changes. Also explains why a permission applies.
 * Public APIs: PermissionResolver (effectiveFor, groupsOf, explain), PermissionExplanation, ExplanationPath
 * Dependencies: @nestjs/common, ../db, ./group-graph, ./authz-version, ./effective-permissions
 * Notes: One small read (the version) per check keeps every instance's cache correct after any change.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle, type Em } from "../db/database-handle.js";
import { Group, GroupEdge, GroupMember, GroupPermission } from "../db/entities/index.js";
import { BUILTIN_GROUP_KEYS } from "../system/builtin-groups.js";
import { AuthzVersion } from "./authz-version.js";
import { EffectivePermissions } from "./effective-permissions.js";
import { GroupGraph } from "./group-graph.js";
import { Permissions, type PermissionName } from "./permission-catalog.js";
import { GUEST_PRINCIPAL, type Preview, type Principal } from "./principal.js";

export interface ExplanationPath {
  /** Groups from the user's own group up to the group holding the grant. */
  readonly groups: readonly { readonly id: string; readonly name: string }[];
  /** The permission actually granted there: the one asked about, or system.admin. */
  readonly grantedAs: string;
  /** How the user is in the first group of the path. */
  readonly membership: "local" | "idp" | "guest";
}

export interface PermissionExplanation {
  readonly permission: string;
  readonly granted: boolean;
  readonly paths: readonly ExplanationPath[];
}

interface CachedEntry {
  readonly version: number;
  readonly permissions: EffectivePermissions;
  /** Direct groups plus every group they inherit from. */
  readonly groups: ReadonlySet<string>;
}

@Injectable()
export class PermissionResolver {
  private readonly version = new AuthzVersion();
  private readonly cache = new Map<string, CachedEntry>();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async effectiveFor(principal: Principal): Promise<EffectivePermissions> {
    return (await this.resolve(principal)).permissions;
  }

  /**
   * Who rules can name for this principal: their groups (inherited ones included) plus, for a user, their own id.
   * Group and user ids are UUIDs from different tables, so one set holds both. Menu, widget and data-filter rules
   * check against this, so a rule naming a user counts like one more group of theirs.
   */
  public async audienceOf(principal: Principal): Promise<ReadonlySet<string>> {
    if (principal.kind === "user" && principal.preview !== undefined) {
      return this.previewAudience(principal.preview);
    }
    const groups = await this.groupsOf(principal);
    return principal.kind === "user" ? new Set([...groups, principal.userId]) : groups;
  }

  /** The audience of a previewed group (a member's view: it and what it inherits), user or signed-out visitor. */
  public async previewAudience(preview: Preview): Promise<ReadonlySet<string>> {
    if (preview.kind === "guest" || preview.id === null) {
      return this.groupsOf(GUEST_PRINCIPAL);
    }
    if (preview.kind === "user") {
      return this.audienceOf({ kind: "user", userId: preview.id, username: "", displayName: "", sessionId: "", sessionMethod: "local" });
    }
    return new GroupGraph(await this.database.fork().find(GroupEdge, {})).inheritedBy([preview.id]);
  }

  /** The principal's groups including inherited ones (Guest's is just the guest group). */
  public async groupsOf(principal: Principal): Promise<ReadonlySet<string>> {
    return (await this.resolve(principal)).groups;
  }

  private async resolve(principal: Principal): Promise<CachedEntry> {
    const em = this.database.fork();
    const key = principal.kind === "guest" ? "guest" : principal.userId;
    const current = await this.version.read(em);
    const cached = this.cache.get(key);
    if (cached?.version === current) {
      return cached;
    }
    const direct = await this.directGroups(em, principal);
    const graph = new GroupGraph(await em.find(GroupEdge, {}));
    const groups = graph.inheritedBy(direct.keys());
    const grants = await em.find(GroupPermission, { group: { $in: [...groups] } });
    const entry: CachedEntry = { version: current, permissions: new EffectivePermissions(grants.map((grant) => grant.permission)), groups };
    if (this.cache.size > 10_000) {
      this.cache.clear();
    }
    this.cache.set(key, entry);
    return entry;
  }

  public async explain(principal: Principal, permission: PermissionName): Promise<PermissionExplanation> {
    const em = this.database.fork();
    const direct = await this.directGroups(em, principal);
    const graph = new GroupGraph(await em.find(GroupEdge, {}));
    const reachable = graph.inheritedBy(direct.keys());
    const wanted = new Set<string>([permission, Permissions.systemAdmin]);
    const grants = (await em.find(GroupPermission, { group: { $in: [...reachable] } })).filter((grant) => wanted.has(grant.permission));
    const names = new Map((await em.find(Group, { id: { $in: [...reachable] } })).map((group) => [group.id, group.name]));
    const paths: ExplanationPath[] = [];
    for (const grant of grants) {
      const path = graph.pathTo(direct.keys(), grant.group);
      const first = path?.[0];
      if (path === undefined || first === undefined) {
        continue;
      }
      paths.push({
        groups: path.map((id) => ({ id, name: names.get(id) ?? id })),
        grantedAs: grant.permission,
        membership: direct.get(first) ?? "guest",
      });
    }
    paths.sort((a, b) => a.groups.length - b.groups.length);
    return { permission, granted: paths.length > 0, paths };
  }

  /** Direct groups mapped to how the principal belongs to them. */
  private async directGroups(em: Em, principal: Principal): Promise<Map<string, "local" | "idp" | "guest">> {
    const direct = new Map<string, "local" | "idp" | "guest">();
    if (principal.kind === "guest") {
      // Guest is for signed-out visitors only; signed-in users never get its grants.
      const guest = await em.findOneOrFail(Group, { key: BUILTIN_GROUP_KEYS.guest });
      direct.set(guest.id, "guest");
      return direct;
    }
    for (const membership of await em.find(GroupMember, { user: principal.userId })) {
      if (!direct.has(membership.group) || membership.source === "local") {
        direct.set(membership.group, membership.source);
      }
    }
    return direct;
  }
}
