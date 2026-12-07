/**
 * Purpose: Links between dashboard users and their accounts on services widgets talk to.
 * Responsibilities: List a user's or a widget's links, set one (per widget and service entry), remove one, and give
 *                   a viewer's account id on a service entry (for people views).
 * Public APIs: LinkedAccountStore (list, listForWidget, set, remove, removeFromWidget, removeMatching, externalIdFor),
 *              LinkedAccountView
 * Dependencies: @nestjs/common, ../../db
 * Notes: Only admins set links (users.manage on a user, widgets.manage on a widget), never the user, so nobody can
 *        claim someone else's account. Links go with the user or the widget. One account id is linked to one person
 *        per service entry: linking it to another moves it, so "self" never shows one person's rows to two people.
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

  public async listForWidget(widgetId: string): Promise<(LinkedAccountView & { readonly userId: string })[]> {
    const links = await this.database.fork().find(LinkedAccount, { widget: widgetId }, { orderBy: { createdAt: "asc" } });
    return links.map((link) => ({ id: link.id, userId: link.user, widgetId: link.widget, serviceEntryId: link.serviceEntry, externalId: link.externalId }));
  }

  /** The viewer's account id on a widget's service entry, if an admin linked one. */
  public async externalIdFor(userId: string, widgetId: string, serviceEntryId: string): Promise<string | undefined> {
    return (await this.database.fork().findOne(LinkedAccount, { user: userId, widget: widgetId, serviceEntry: serviceEntryId }))?.externalId;
  }

  public async set(userId: string, widgetId: string, serviceEntryId: string, externalId: string): Promise<void> {
    const em = this.database.fork();
    if ((await em.count(User, { id: userId })) === 0 || (await em.count(Widget, { id: widgetId })) === 0) {
      throw new NotFoundError("User or widget not found.");
    }
    await em.nativeDelete(LinkedAccount, { widget: widgetId, serviceEntry: serviceEntryId, externalId, user: { $ne: userId } });
    const existing = await em.findOne(LinkedAccount, { user: userId, widget: widgetId, serviceEntry: serviceEntryId });
    if (existing === null) {
      await em.insert(LinkedAccount, { id: randomUUID(), user: userId, widget: widgetId, serviceEntry: serviceEntryId, externalId, createdAt: new Date() });
    } else {
      existing.externalId = externalId;
      await em.flush();
    }
  }

  /** Removes a person's links to `externalId` on these service entries (the ones their sign-in made). */
  public async removeMatching(userId: string, widgetId: string, entryIds: readonly string[], externalId: string): Promise<void> {
    if (entryIds.length > 0) {
      await this.database.fork().nativeDelete(LinkedAccount, { user: userId, widget: widgetId, serviceEntry: { $in: [...entryIds] }, externalId });
    }
  }

  public async removeFromWidget(widgetId: string, linkId: string): Promise<void> {
    if ((await this.database.fork().nativeDelete(LinkedAccount, { id: linkId, widget: widgetId })) === 0) {
      throw new NotFoundError("Link not found.");
    }
  }

  public async remove(userId: string, linkId: string): Promise<void> {
    if ((await this.database.fork().nativeDelete(LinkedAccount, { id: linkId, user: userId })) === 0) {
      throw new NotFoundError("Link not found.");
    }
  }
}
