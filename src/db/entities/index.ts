/**
 * Purpose: The list of every entity the dashboard owns, for connect() and the migration generator.
 * Responsibilities: Export `entities` and re-export entity classes.
 * Public APIs: entities, entity classes
 * Dependencies: ./*.entity
 * Notes: Every table is prefixed calomir_; anything else in the database is not ours.
 */
import { AuditEvent } from "./audit-event.entity.js";
import { GroupEdge } from "./group-edge.entity.js";
import { GroupMember } from "./group-member.entity.js";
import { GroupPasswordPolicy } from "./group-password-policy.entity.js";
import { GroupPermission } from "./group-permission.entity.js";
import { Group } from "./group.entity.js";
import { IdpGroupMapping } from "./idp-group-mapping.entity.js";
import { LoginChallenge } from "./login-challenge.entity.js";
import { MenuItemGroup } from "./menu-item-group.entity.js";
import { MenuItem } from "./menu-item.entity.js";
import { OidcLoginState } from "./oidc-login-state.entity.js";
import { OidcProvider } from "./oidc-provider.entity.js";
import { Preference } from "./preference.entity.js";
import { Session } from "./session.entity.js";
import { SystemState } from "./system-state.entity.js";
import { InstalledTheme } from "./theme.entity.js";
import { UserIdentity } from "./user-identity.entity.js";
import { UserMfa } from "./user-mfa.entity.js";
import { User } from "./user.entity.js";

export {
  AuditEvent, Group, GroupEdge, GroupMember, GroupPasswordPolicy, GroupPermission, IdpGroupMapping, InstalledTheme, LoginChallenge,
  MenuItem, MenuItemGroup, OidcLoginState, OidcProvider, Preference, Session, SystemState, User, UserIdentity, UserMfa,
};

export const entities = [
  User, Group, GroupEdge, GroupPermission, GroupMember, Session, AuditEvent, SystemState,
  OidcProvider, UserIdentity, IdpGroupMapping, OidcLoginState, UserMfa, LoginChallenge,
  MenuItem, MenuItemGroup, GroupPasswordPolicy, InstalledTheme, Preference,
];
