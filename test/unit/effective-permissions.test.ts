/**
 * Purpose: Unit tests for EffectivePermissions.
 */
import { describe, expect, it } from "vitest";
import { EffectivePermissions } from "../../src/permissions/effective-permissions.js";
import { Permissions } from "../../src/permissions/permission-catalog.js";

describe("effective permissions", () => {
  it("grants only what is listed", () => {
    const effective = new EffectivePermissions([Permissions.auditRead]);
    expect(effective.has(Permissions.auditRead)).toBe(true);
    expect(effective.has(Permissions.usersManage)).toBe(false);
  });

  it("treats system.admin as every permission", () => {
    const effective = new EffectivePermissions([Permissions.systemAdmin]);
    expect(effective.has(Permissions.settingsManage)).toBe(true);
    expect(effective.isAdmin).toBe(true);
  });
});
