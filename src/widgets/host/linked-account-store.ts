/**
 * Purpose: Links between dashboard users and their accounts on services widgets talk to.
 * Responsibilities: List a user's links, set one (per widget and service entry), and remove one.
 * Public APIs: LinkedAccountStore, LinkedAccountView
 * Dependencies: @nestjs/common, ../../db
 * Notes: Only admins (users.manage) set links, never the user, so nobody can claim someone else's account. Links go
 *        with the user or the widget. Widgets don't use them yet (a later per-user filter can).
 */
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { LinkedAccount, User, Widget } from "../../db/entities/index.js";
import { NotFoundError } from "../../errors/app-errors.js";

export interface LinkedAccountView {
  readonly id: string;
  readonly widgetId: string;
  readonly serviceEntryId: string;
  readonly externalId: string;
}

@Injectable()
export class LinkedAccountStore {
  public constructor(@Inject(DatabaseHandle) private readonly database: DatabaseHandle) {}

  public async list(userId: string): Promise<LinkedAccountView[]> {
    const links = await this.database.fork().find(LinkedAccount, { user: userId });
    return links.map((link) => ({ id: link.id, widgetId: link.widget, serviceEntryId: link.serviceEntry, externalId: link.externalId }));
  }

  public async set(userId: string, widgetId: string, serviceEntryId: string, externalId: string): Promise<void> {
    const em = this.database.fork();
    if ((await em.count(User, { id: userId })) === 0 || (await em.count(Widget, { id: widgetId })) === 0) {
      throw new NotFoundError("User or widget not found.");
    }
    const existing = await em.findOne(LinkedAccount, { user: userId, widget: widgetId, serviceEntry: serviceEntryId });
    if (existing === null) {
      await em.insert(LinkedAccount, { id: randomUUID(), user: userId, widget: widgetId, serviceEntry: serviceEntryId, externalId, createdAt: new Date() });
    } else {
      existing.externalId = externalId;
      await em.flush();
    }
  }

  public async remove(userId: string, linkId: string): Promise<void> {
    if ((await this.database.fork().nativeDelete(LinkedAccount, { id: linkId, user: userId })) === 0) {
      throw new NotFoundError("Link not found.");
    }
  }
}
