/**
 * Purpose: MikroORM entity for a group's password policy.
 * Responsibilities: Define calomir_group_password_policy: one policy (JSON) per group.
 * Public APIs: GroupPasswordPolicy, GroupPasswordPolicySchema
 * Dependencies: @mikro-orm/core defineEntity, ./group.entity
 * Notes: Members must meet the strictest of the default policy and every group policy that applies to them
 *        (see src/auth/password-policy.ts). The JSON is validated with zod whenever it's read.
 */
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";

export const GroupPasswordPolicySchema = defineEntity({
  name: "GroupPasswordPolicy",
  tableName: "calomir_group_password_policy",
  properties: {
    group: () => p.oneToOne(Group).mapToPk().primary().deleteRule("cascade"),
    policy: p.json<Record<string, unknown>>(),
    updatedAt: p.datetime().onCreate(() => new Date()),
  },
});

export class GroupPasswordPolicy extends GroupPasswordPolicySchema.class {}
GroupPasswordPolicySchema.setClass(GroupPasswordPolicy);
