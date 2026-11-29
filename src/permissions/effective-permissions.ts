/**
 * Purpose: The set of permissions a principal holds after inheritance.
 * Responsibilities: Answer has(permission), treating system.admin as implying everything and a refinement
 *                   (e.g. users.manage.passwords) as held only together with its parent.
 * Public APIs: EffectivePermissions
 * Dependencies: ./permission-catalog
 * Notes: Immutable value object; safe to cache and share.
 */
import { parentOf, Permissions, type PermissionName } from "./permission-catalog.js";

export class EffectivePermissions {
  private readonly granted: ReadonlySet<string>;

  public constructor(granted: Iterable<string>) {
    this.granted = new Set(granted);
  }

  /** True for system.admin; otherwise the permission and, for a refinement, its parent must both be held. */
  public has(permission: PermissionName): boolean {
    if (this.granted.has(Permissions.systemAdmin)) {
      return true;
    }
    const parent = parentOf(permission);
    return this.granted.has(permission) && (parent === undefined || this.has(parent));
  }

  public get isAdmin(): boolean {
    return this.granted.has(Permissions.systemAdmin);
  }

  /** Granted permissions that count (a refinement without its parent is left out). */
  public list(): string[] {
    return [...this.granted].filter((permission) => {
      const parent = parentOf(permission);
      return parent === undefined || this.granted.has(Permissions.systemAdmin) || this.has(parent);
    }).sort();
  }
}
