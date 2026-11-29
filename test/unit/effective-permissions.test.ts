/**
 * Purpose: Unit tests for effective permissions with refinements.
 * Responsibilities: A refinement counts only with its parent; system.admin implies everything; list() leaves
 *                   out refinements without their parent.
 */
import { describe, expect, it } from "vitest";
import { EffectivePermissions } from "../../src/permissions/effective-permissions.js";

describe("effective permissions", () => {
  it("counts a refinement only together with the permission it refines", () => {
    expect(new EffectivePermissions(["users.manage", "users.manage.passwords"]).has("users.manage.passwords")).toBe(true);
    expect(new EffectivePermissions(["users.manage.passwords"]).has("users.manage.passwords")).toBe(false);
    expect(new EffectivePermissions(["users.manage"]).has("users.manage.passwords")).toBe(false);
    expect(new EffectivePermissions(["system.admin"]).has("users.manage.passwords")).toBe(true);
  });

  it("lists only permissions that count", () => {
    expect(new EffectivePermissions(["users.manage.passwords", "audit.read"]).list()).toEqual(["audit.read"]);
    expect(new EffectivePermissions(["users.manage", "users.manage.passwords"]).list()).toEqual(["users.manage", "users.manage.passwords"]);
  });
});
