/**
 * Purpose: The list of every entity the dashboard owns, for connect() and the migration generator.
 * Responsibilities: Export `entities` and re-export entity classes.
 * Public APIs: entities, entity classes
 * Dependencies: ./*.entity
 * Notes: Every table is prefixed calomir_; anything else in the database is not ours.
 */
import { AuditEvent } from "./audit-event.entity.js";
import { CustomIcon } from "./custom-icon.entity.js";
import { EmailToken } from "./email-token.entity.js";
import { GroupEdge } from "./group-edge.entity.js";
import { GroupMember } from "./group-member.entity.js";
import { GroupPasswordPolicy } from "./group-password-policy.entity.js";
import { GroupPermission } from "./group-permission.entity.js";
import { Group } from "./group.entity.js";
import { IdpGroupMapping } from "./idp-group-mapping.entity.js";
import { Job } from "./job.entity.js";
import { LoginChallenge } from "./login-challenge.entity.js";
import { MenuItemGroup } from "./menu-item-group.entity.js";
import { MenuItem } from "./menu-item.entity.js";
import { MenuItemUser } from "./menu-item-user.entity.js";
import { OidcLoginState } from "./oidc-login-state.entity.js";
import { OidcProvider } from "./oidc-provider.entity.js";
import { Preference } from "./preference.entity.js";
import { Repository } from "./repository.entity.js";
import { Session } from "./session.entity.js";
import { SystemState } from "./system-state.entity.js";
import { InstalledTheme } from "./theme.entity.js";
import { ThemeImage } from "./theme-image.entity.js";
import { LinkedAccount } from "./linked-account.entity.js";
import { ScopeRule } from "./scope-rule.entity.js";
import { ScopeRuleUser } from "./scope-rule-user.entity.js";
import { Secret } from "./secret.entity.js";
import { WidgetGroup } from "./widget-group.entity.js";
import { WidgetFile } from "./widget-file.entity.js";
import { WidgetPackage } from "./widget-package.entity.js";
import { WidgetPersonalSource } from "./widget-personal-source.entity.js";
import { WidgetSignIn } from "./widget-sign-in.entity.js";
import { WidgetSharedStorage } from "./widget-shared-storage.entity.js";
import { OAuthClientRow } from "./oauth-client.entity.js";
import { WidgetStorage } from "./widget-storage.entity.js";
import { WidgetUser } from "./widget-user.entity.js";
import { Widget } from "./widget.entity.js";
import { UserIdentity } from "./user-identity.entity.js";
import { UserMfa } from "./user-mfa.entity.js";
import { User } from "./user.entity.js";

export {
  AuditEvent, CustomIcon, EmailToken, Group, GroupEdge, GroupMember, GroupPasswordPolicy, GroupPermission, IdpGroupMapping, InstalledTheme, Job, LoginChallenge,
  LinkedAccount, MenuItem, MenuItemGroup, MenuItemUser, OidcLoginState, OidcProvider, Preference, Repository, ScopeRule, ScopeRuleUser, Secret, Session,
  SystemState, ThemeImage, User, UserIdentity, UserMfa, Widget, WidgetFile, WidgetGroup, WidgetPackage, WidgetPersonalSource, WidgetSharedStorage, WidgetSignIn, WidgetStorage, WidgetUser, OAuthClientRow,
};

export const entities = [
  User, Group, GroupEdge, GroupPermission, GroupMember, Session, AuditEvent, SystemState,
  OidcProvider, UserIdentity, IdpGroupMapping, OidcLoginState, UserMfa, LoginChallenge,
  MenuItem, MenuItemGroup, GroupPasswordPolicy, InstalledTheme, Preference,
  Secret, WidgetPackage, WidgetFile, Widget, WidgetGroup, ScopeRule, LinkedAccount, Job,
  MenuItemUser, WidgetUser, ScopeRuleUser, EmailToken, CustomIcon, ThemeImage, Repository, WidgetStorage, WidgetPersonalSource, WidgetSignIn, WidgetSharedStorage, OAuthClientRow,
];
