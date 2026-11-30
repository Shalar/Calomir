/**
 * Purpose: Group ids and names for pickers (menu items, widgets), without the rest of the group admin data.
 * Responsibilities: List every group's id, key, name and direct parents, sorted by name.
 * Public APIs: listGroupNames, GroupName
 * Dependencies: ../db
 * Notes: Exposed to admins who choose who sees something (menu.manage, widgets.manage) but may not manage groups;
 *        names, ids and inheritance only, no members or permissions.
 */
import type { Em } from "../db/database-handle.js";
import { Group, GroupEdge } from "../db/entities/index.js";

export interface GroupName {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  /** Groups this one inherits from (directly), so pickers can tell who is covered through inheritance. */
  readonly parents: readonly string[];
}

export async function listGroupNames(em: Em): Promise<GroupName[]> {
  const [groups, edges] = await Promise.all([em.find(Group, {}), em.find(GroupEdge, {})]);
  return groups
    .map((group) => ({ id: group.id, key: group.key, name: group.name, parents: edges.filter((edge) => edge.child === group.id).map((edge) => edge.parent) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
