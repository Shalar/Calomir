/**
 * Purpose: The list of every entity the dashboard owns, for connect() and the migration generator.
 * Responsibilities: Export `entities` and re-export entity classes.
 * Public APIs: entities, entity classes
 * Dependencies: ./*.entity
 * Notes: Every table is prefixed calomir_; anything else in the database is not ours.
 */
import { AuditEvent } from "./audit-event.entity.js";
import { GroupMember } from "./group-member.entity.js";
import { GroupPermission } from "./group-permission.entity.js";
import { Group } from "./group.entity.js";
import { Session } from "./session.entity.js";
import { SystemState } from "./system-state.entity.js";
import { User } from "./user.entity.js";

export { AuditEvent, Group, GroupMember, GroupPermission, Session, SystemState, User };

export const entities = [User, Group, GroupPermission, GroupMember, Session, AuditEvent, SystemState];
