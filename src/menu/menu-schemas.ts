/**
 * Purpose: Runtime validation for menu admin requests.
 * Responsibilities: Define zod schemas for creating, updating and moving menu entries.
 * Public APIs: menuEntryCreateSchema, menuEntryUpdateSchema, menuMoveSchema, MenuEntryCreate, MenuEntryUpdate, MenuMove
 * Dependencies: zod
 * Notes: Item URLs must be http(s): no javascript:, data: or relative URLs end up in a frame or link.
 *        Structural rules (folders top level, one level of nesting) are checked by MenuAdminService.
 */
import { z } from "zod";

const label = z.string().trim().min(1).max(128);
const url = z.url({ protocol: /^https?$/ }).max(2048);
/** Where Calomir's server reaches the app (for status badges and widget links); no user names or passwords. */
const pingUrl = z.url({ protocol: /^https?$/ }).max(2048)
  .refine((value) => { const parsed = new URL(value); return parsed.username === "" && parsed.password === ""; }, "Leave out user names and passwords.")
  .nullable().optional();
const icon = z.string().trim().max(255).nullable().optional();
const groups = z.array(z.uuid()).max(200).optional();
const users = z.array(z.uuid()).max(200).optional();

export const menuEntryCreateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("folder"),
    label,
    icon,
    enabled: z.boolean().optional(),
  }).strict(),
  z.object({
    kind: z.literal("item"),
    label,
    url,
    pingUrl,
    parentId: z.uuid().nullable().optional(),
    openMode: z.enum(["frame", "tab"]).optional(),
    icon,
    enabled: z.boolean().optional(),
    allowGroups: groups,
    denyGroups: groups,
    allowUsers: users,
    denyUsers: users,
  }).strict(),
]);

export const menuEntryUpdateSchema = z.object({
  version: z.number().int().min(1),
  label: label.optional(),
  url: url.optional(),
  pingUrl,
  openMode: z.enum(["frame", "tab"]).optional(),
  icon,
  enabled: z.boolean().optional(),
  allowGroups: groups,
  denyGroups: groups,
  allowUsers: users,
  denyUsers: users,
}).strict();

export const menuMoveSchema = z.object({
  version: z.number().int().min(1),
  /** Target folder, or null for the top level. */
  parentId: z.uuid().nullable(),
  /** Sibling to place the entry after, or null for first place. */
  afterId: z.uuid().nullable(),
}).strict();

export type MenuEntryCreate = z.infer<typeof menuEntryCreateSchema>;
export type MenuEntryUpdate = z.infer<typeof menuEntryUpdateSchema>;
export type MenuMove = z.infer<typeof menuMoveSchema>;
