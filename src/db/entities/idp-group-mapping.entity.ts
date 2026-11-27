/**
 * Purpose: MikroORM entity mapping a group name from an IdP's claims to a dashboard group.
 * Responsibilities: Define calomir_idp_group_mapping.
 * Public APIs: IdpGroupMapping, IdpGroupMappingSchema
 * Dependencies: @mikro-orm/core defineEntity, ./group.entity, ./oidc-provider.entity
 * Notes: The dashboard never copies IdP groups; it only maps claim values onto groups admins created.
 */
import { randomUUID } from "node:crypto";
import { defineEntity, p } from "@mikro-orm/core";
import { Group } from "./group.entity.js";
import { OidcProvider } from "./oidc-provider.entity.js";

export const IdpGroupMappingSchema = defineEntity({
  name: "IdpGroupMapping",
  tableName: "calomir_idp_group_mapping",
  uniques: [{ properties: ["provider", "externalGroup", "group"] }],
  properties: {
    id: p.uuid().primary().onCreate(() => randomUUID()),
    provider: () => p.manyToOne(OidcProvider).mapToPk().deleteRule("cascade"),
    externalGroup: p.string().length(255),
    group: () => p.manyToOne(Group).mapToPk().deleteRule("cascade").index(),
  },
});

export class IdpGroupMapping extends IdpGroupMappingSchema.class {}
IdpGroupMappingSchema.setClass(IdpGroupMapping);
