/**
 * Purpose: MikroORM entity linking a user to a group.
 * Responsibilities: Define calomir_group_member, recording whether the membership is local or IdP-owned.
 * Public APIs: GroupMember, GroupMemberSchema, MembershipSource
 * Dependencies: @mikro-orm/core defineEntity, ./group.entity, ./user.entity
 * Notes: IdP-owned rows ("idp") are replaced at each sign-in or refresh and are read-only in the UI.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";
import { User } from "./user.entity.js";

export type MembershipSource = "local" | "idp";

export const GroupMemberSchema = defineEntity({
  name: "GroupMember",
  tableName: "calomir_group_member",
  uniques: [{ properties: ["group", "user", "source"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    group: () => p.manyToOne(Group).mapToPk().deleteRule("cascade"),
    user: () => p.manyToOne(User).mapToPk().deleteRule("cascade").index(),
    source: p.string().length(16).$type<MembershipSource>().default("local"),
  },
});

export class GroupMember extends GroupMemberSchema.class {}
GroupMemberSchema.setClass(GroupMember);
