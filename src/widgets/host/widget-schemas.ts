/**
 * Purpose: Input shapes for the widget admin routes.
 * Responsibilities: zod schemas for creating, updating and moving widgets, enabling packages, scope rules, linked
 *                   accounts, widget action calls and package uploads.
 * Public APIs: widgetCreateSchema, widgetUpdateSchema, widgetMoveSchema, widgetTypeSchema, scopeRulesSchema,
 *              linkedAccountSchema, actionCallSchema, packageUploadSchema, WidgetCreate, WidgetUpdate
 * Dependencies: zod
 * Notes: A widget's settings are validated separately against its type's manifest (settingsSchemaFor).
 */
import { z } from "zod";

const groups = z.array(z.uuid()).max(200);
const users = z.array(z.uuid()).max(200);
/** Admin-set storage caps: up to 16 MiB per user, and an optional total up to 1 GiB (null: unlimited). */
export const STORAGE_PER_USER_MAX = 16 * 1024 * 1024;
const storagePerUser = z.number().int().min(0).max(STORAGE_PER_USER_MAX);
const storageTotal = z.number().int().min(0).max(1024 * 1024 * 1024).nullable();

export const widgetCreateSchema = z.object({
  type: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(128),
  enabled: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()),
  allowGroups: groups,
  /** Allowed groups that may also change data (default: none, read only). */
  writeGroups: groups.default([]),
  /** Individual users who see it, and those who may also change data. */
  allowUsers: users.default([]),
  writeUsers: users.default([]),
  /** Storage caps in bytes, for widgets whose manifest declares storage (default: its recommendation, unlimited). */
  storagePerUser: storagePerUser.optional(),
  storageTotal: storageTotal.optional(),
}).strict();

export const widgetUpdateSchema = z.object({
  version: z.number().int().min(1),
  title: z.string().trim().min(1).max(128).optional(),
  enabled: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  allowGroups: groups.optional(),
  writeGroups: groups.optional(),
  allowUsers: users.optional(),
  writeUsers: users.optional(),
  storagePerUser: storagePerUser.optional(),
  storageTotal: storageTotal.optional(),
}).strict();

/** Put the widget after `afterId` (null: first). */
export const widgetMoveSchema = z.object({ afterId: z.uuid().nullable() }).strict();

/** Enabling a package approves everything its current manifest declares. */
export const widgetTypeSchema = z.object({ enabled: z.boolean() }).strict();

export const scopeRulesSchema = z.object({
  rules: z.array(z.union([
    z.object({ groupId: z.uuid(), scope: z.string().min(1).max(160) }).strict(),
    z.object({ userId: z.uuid(), scope: z.string().min(1).max(160) }).strict(),
  ])).max(2000),
}).strict();

export const linkedAccountSchema = z.object({ widgetId: z.uuid(), serviceEntryId: z.uuid(), externalId: z.string().trim().min(1).max(255) }).strict();

/** A widget's request to run one of its actions (from the host page, on behalf of the sandboxed widget). */
export const actionCallSchema = z.object({
  service: z.uuid(),
  path: z.record(z.string(), z.unknown()).optional(),
  query: z.record(z.string(), z.unknown()).optional(),
  body: z.record(z.string(), z.unknown()).optional(),
}).strict();

/** The upload route, which gets a larger JSON body limit (nest-app-factory). */
export const PACKAGE_UPLOAD_PATH = "/api/admin/widget-packages";

/** A package upload: the zip, base64-encoded (API writes are JSON-only). */
export const packageUploadSchema = z.object({ data: z.base64().max(3 * 1024 * 1024) }).strict();

export type WidgetCreate = z.infer<typeof widgetCreateSchema>;
export type WidgetUpdate = z.infer<typeof widgetUpdateSchema>;
