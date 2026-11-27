/**
 * Purpose: Computes effective permissions through the group graph, with a cache.
 * Responsibilities: Collect a principal's direct groups (memberships plus the implicit guest group),
 *                   expand them through inheritance edges, union the grants, and cache the result until
 *                   the authz version changes. Also explains why a permission applies.
 * Public APIs: PermissionResolver, PermissionExplanation, ExplanationPath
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
import type { Principal } from "./principal.js";

export interface ExplanationPath {
  /** Groups from the user's own group up to the group holding the grant. */
  readonly groups: readonly { readonly id: string; readonly name: string }[];
  /** The permission actually granted there: the one asked about, or system.admin. */
  readonly grantedAs: string;
  /** How the user is in the first group of the path. */
  readonly membership: "local" | "idp" | "everyone";
}

export interface PermissionExplanation {
  readonly permission: string;
  readonly granted: boolean;
  readonly paths: readonly ExplanationPath[];
}

interface CachedEntry {
  readonly version: number;
  readonly permissions: EffectivePermissions;
}

@Injectable()
export class PermissionResolver {
  private readonly version = new AuthzVersion();
  private readonly cache = new Map<string, CachedEntry>();

  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async effectiveFor(principal: Principal): Promise<EffectivePermissions> {
    const em = this.database.fork();
    const key = principal.kind === "guest" ? "guest" : principal.userId;
    const current = await this.version.read(em);
    const cached = this.cache.get(key);
    if (cached?.version === current) {
      return cached.permissions;
    }
    const direct = await this.directGroups(em, principal);
    const graph = new GroupGraph(await em.find(GroupEdge, {}));
    const grants = await em.find(GroupPermission, { group: { $in: [...graph.inheritedBy(direct.keys())] } });
    const permissions = new EffectivePermissions(grants.map((grant) => grant.permission));
    if (this.cache.size > 10_000) {
      this.cache.clear();
    }
    this.cache.set(key, { version: current, permissions });
    return permissions;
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
        membership: direct.get(first) ?? "everyone",
      });
    }
    paths.sort((a, b) => a.groups.length - b.groups.length);
    return { permission, granted: paths.length > 0, paths };
  }

  /** Direct groups mapped to how the principal belongs to them. */
  private async directGroups(em: Em, principal: Principal): Promise<Map<string, "local" | "idp" | "everyone">> {
    const guest = await em.findOneOrFail(Group, { key: BUILTIN_GROUP_KEYS.guest });
    const direct = new Map<string, "local" | "idp" | "everyone">([[guest.id, "everyone"]]);
    if (principal.kind === "user") {
      for (const membership of await em.find(GroupMember, { user: principal.userId })) {
        if (!direct.has(membership.group) || membership.source === "local") {
          direct.set(membership.group, membership.source);
        }
      }
    }
    return direct;
  }
}
