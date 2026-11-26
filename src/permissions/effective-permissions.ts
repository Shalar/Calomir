/**
 * Purpose: The set of permissions a principal holds after inheritance.
 * Responsibilities: Answer has(permission), treating system.admin as implying everything.
 * Public APIs: EffectivePermissions
 * Dependencies: ./permission-catalog
 * Notes: Immutable value object; safe to cache and share.
 */
import { Permissions, type PermissionName } from "./permission-catalog.js";

export class EffectivePermissions {
  private readonly granted: ReadonlySet<string>;

  public constructor(granted: Iterable<string>) {
    this.granted = new Set(granted);
  }

  public has(permission: PermissionName): boolean {
    return this.granted.has(Permissions.systemAdmin) || this.granted.has(permission);
  }

  public get isAdmin(): boolean {
    return this.granted.has(Permissions.systemAdmin);
  }

  public list(): string[] {
    return [...this.granted].sort();
  }
}
