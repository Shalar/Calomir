/**
 * Purpose: Links people to their accounts on a widget's service by email, when an admin asks (the Linked accounts
 *          section's "Link by email"), for people views.
 * Responsibilities: Read the service's accounts with their emails (the manifest's `people[].accounts.email`), match
 *                   them to Calomir users whose email Calomir trusts, and link only where nothing is linked yet: one
 *                   account per email and one person per email, or that email is skipped.
 * Public APIs: EmailLinksService, EmailLinkResult
 * Dependencies: @nestjs/common, ../../db, ../../errors/app-errors, ../../permissions/principal, ./outbound-call.service,
 *               ./linked-account-store, ./data-filters, ./widget-packages.service, ./widget-store, ./widget-manifest
 * Notes: An email counts when Calomir confirmed it (a link sent to it) or the sign-in provider the person's account
 *        belongs to vouched for it at their last sign-in (marked it verified, or is trusted for emails): both set
 *        emailVerifiedAt. An unverified provider address doesn't count, since people may set it to anyone's. Never replaces a link (from a person's own
 *        sign-in or an admin): it only fills gaps. Matching is case-insensitive and exact; nothing is guessed.
 */
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseHandle } from "../../db/database-handle.js";
import { User } from "../../db/entities/index.js";
import { InvalidInputError, NotFoundError } from "../../errors/app-errors.js";
import type { Principal } from "../../permissions/principal.js";
import { itemsIn, valueAt } from "./data-filters.js";
import { LinkedAccountStore } from "./linked-account-store.js";
import { OutboundCallService } from "./outbound-call.service.js";
import { serviceEntriesOf } from "./widget-manifest.js";
import { WidgetPackagesService } from "./widget-packages.service.js";
import { WidgetStore } from "./widget-store.js";

export interface EmailLinkResult {
  /** People newly linked. */
  readonly linked: number;
  /** Emails left alone: on several accounts, or several people's. */
  readonly ambiguous: number;
}

@Injectable()
export class EmailLinksService {
  public constructor(
    @Inject(DatabaseHandle) private readonly database: DatabaseHandle,
    @Inject(WidgetStore) private readonly store: WidgetStore,
    @Inject(WidgetPackagesService) private readonly packages: WidgetPackagesService,
    @Inject(OutboundCallService) private readonly outbound: OutboundCallService,
    @Inject(LinkedAccountStore) private readonly links: LinkedAccountStore,
  ) {}

  public async linkByEmail(principal: Principal, widgetId: string, entryId: string): Promise<EmailLinkResult> {
    const widget = await this.store.get(widgetId);
    const manifest = await this.packages.approvedManifest(widget.type);
    const entry = serviceEntriesOf(manifest, OutboundCallService.settingsOf(manifest, widget)).find((candidate) => candidate.id === entryId);
    if (entry === undefined) {
      throw new NotFoundError("That service isn't one of this widget's.");
    }
    const source = manifest.actions.filter((action) => action.service === entry.kind).flatMap((action) => action.people ?? []).find((spec) => spec.accounts?.email !== undefined)?.accounts;
    if (source?.email === undefined) {
      throw new InvalidInputError("This service's accounts don't say their email.");
    }
    // The service's accounts by email (lowercased), each email on exactly one account.
    const accounts = new Map<string, string | null>();
    const located = itemsIn(await this.outbound.call("configure", principal, widget, source.action, entry.id, {}), source.items);
    const rows = located === undefined ? [] : located.kind === "list" ? located.items : located.entries.map(([, item]) => item);
    let ambiguous = 0;
    for (const row of rows) {
      const id = valueAt(row, source.id);
      const email = valueAt(row, source.email);
      if ((typeof id !== "string" && typeof id !== "number") || typeof email !== "string" || !email.includes("@")) {
        continue;
      }
      const key = email.trim().toLowerCase();
      accounts.set(key, accounts.has(key) ? null : String(id));
    }
    // Calomir's people whose email it trusts, each email one person's.
    const users = await this.database.fork().find(User, { disabled: false, email: { $ne: null } });
    const people = new Map<string, string | null>();
    for (const user of users.filter((candidate) => candidate.emailVerifiedAt != null)) {
      const key = (user.email ?? "").trim().toLowerCase();
      people.set(key, people.has(key) ? null : user.id);
    }
    const existing = (await this.links.listForWidget(widgetId)).filter((link) => link.serviceEntryId === entryId);
    const linkedPeople = new Set(existing.map((link) => link.userId));
    const linkedAccounts = new Set(existing.map((link) => link.externalId));
    let linked = 0;
    for (const [email, account] of accounts) {
      const person = people.get(email);
      if (person === undefined) {
        continue;
      }
      if (account === null || person === null) {
        ambiguous += 1;
        continue;
      }
      if (!linkedPeople.has(person) && !linkedAccounts.has(account)) {
        await this.links.set(person, widgetId, entryId, account);
        linked += 1;
      }
    }
    return { linked, ambiguous };
  }
}
