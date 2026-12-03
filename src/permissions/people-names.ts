/**
 * Purpose: People (users) for pickers that can name individual users: menu items, widget access, data filters.
 * Responsibilities: List every user's id, username and display name, sorted by display name.
 * Public APIs: listPeople, PersonName
 * Dependencies: ../db
 * Notes: Exposed to admins who choose who sees something (menu.manage, widgets.manage) but may not manage users;
 *        names and ids only: no email, groups, sign-in details or secrets. Single sign-on users appear once they
 *        have signed in (that's when their account is created). Disabled users are marked so pickers can say so.
 */
import type { Em } from "../db/database-handle.js";
import { User } from "../db/entities/index.js";

export interface PersonName {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly disabled: boolean;
}

export async function listPeople(em: Em): Promise<PersonName[]> {
  const users = await em.find(User, {}, { fields: ["id", "username", "displayName", "disabled"] });
  return users
    .map((user) => ({ id: user.id, username: user.username, displayName: user.displayName, disabled: user.disabled }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.username.localeCompare(b.username));
}
