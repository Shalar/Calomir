/**
 * Purpose: Shapes of the menu as stored (snapshot) and as sent to users and admins.
 * Responsibilities: Define MenuSnapshot (everything, for admins and filtering) and UserMenu (one user's
 *                   filtered view).
 * Public APIs: MenuSnapshot, SnapshotEntry, AdminMenu, AdminMenuEntry, UserMenu, UserMenuEntry, UserMenuItem
 * Dependencies: ../db/entities (type-only)
 * Notes: Group rules are group ids. Entries in a snapshot are already in display order.
 */
import type { FrameStatus, MenuEntryKind, MenuOpenMode } from "../db/entities/menu-item.entity.js";

export interface SnapshotEntry {
  readonly id: string;
  readonly kind: MenuEntryKind;
  readonly parentId: string | null;
  readonly position: string;
  readonly label: string;
  readonly url: string | null;
  /** The address Calomir's server reaches the app at, when it differs from url (internal, e.g. a Docker name). */
  readonly pingUrl: string | null;
  readonly openMode: MenuOpenMode;
  readonly icon: string | null;
  readonly enabled: boolean;
  readonly frameStatus: FrameStatus | null;
  readonly version: number;
  readonly allowGroups: readonly string[];
  readonly denyGroups: readonly string[];
  /** Individual users allowed or denied, on top of the groups. */
  readonly allowUsers: readonly string[];
  readonly denyUsers: readonly string[];
}

/** All entries, top-level first and then folder children, each list in position order. */
export interface MenuSnapshot {
  readonly menuVersion: number;
  readonly entries: readonly SnapshotEntry[];
}

export interface AdminMenuEntry extends SnapshotEntry {
  /** Folder children in order; empty for items. */
  readonly children: readonly AdminMenuEntry[];
}

export interface AdminMenu {
  readonly menuVersion: number;
  readonly entries: readonly AdminMenuEntry[];
}

export interface UserMenuItem {
  readonly kind: "item";
  readonly id: string;
  readonly label: string;
  readonly url: string;
  /** The ping address's origin only (never its path), so a widget's link on it can open in this app's frame. */
  readonly pingOrigin: string | null;
  readonly openMode: MenuOpenMode;
  readonly icon: string | null;
  /** "blocked": the site refuses to be framed, so the frame shows a message instead. */
  readonly frameStatus: FrameStatus | null;
}

export interface UserMenuFolder {
  readonly kind: "folder";
  readonly id: string;
  readonly label: string;
  readonly icon: string | null;
  readonly items: readonly UserMenuItem[];
}

export type UserMenuEntry = UserMenuFolder | UserMenuItem;

export interface UserMenu {
  readonly entries: readonly UserMenuEntry[];
}
