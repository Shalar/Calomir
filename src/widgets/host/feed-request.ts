/**
 * Purpose: Helpers for widget services that read iCalendar feeds.
 * Responsibilities: Check a secret that *is* a feed address (http or https, at the service entry's origin, which the
 *                   secret allows); parse a fetched feed into events for the asked range, with a plain error otherwise.
 * Public APIs: secretFeedUrl, feedEvents
 * Dependencies: ../../errors/app-errors, ./ics-events
 * Notes: The address never reaches the browser or the log: error messages name the service only.
 */
import { ForbiddenError, ServiceCallError } from "../../errors/app-errors.js";
import { icsEvents, type IcsEvent } from "./ics-events.js";

const DAY_MS = 86_400_000;

/** The feed address held in a secret, if it's a web address at the entry's origin; refuses anything else. */
export function secretFeedUrl(secret: string, entryUrl: string, service: string): string {
  let feed: URL;
  try {
    feed = new URL(secret.trim());
  } catch {
    throw new ForbiddenError(`${service}'s secret isn't a web address. For a calendar feed, the secret's value is the feed's full address.`);
  }
  if ((feed.protocol !== "http:" && feed.protocol !== "https:") || feed.origin !== new URL(entryUrl).origin) {
    throw new ForbiddenError(`${service}'s secret points somewhere other than the service's address.`);
  }
  return feed.toString();
}

/** Events in [start, end) from the query (ISO date-times), else the next 31 days. */
export function feedEvents(text: string, service: string, query: URLSearchParams): IcsEvent[] {
  const now = Date.now();
  const from = new Date(query.get("start") ?? now);
  const to = new Date(query.get("end") ?? now + 31 * DAY_MS);
  try {
    return icsEvents(text, Number.isNaN(from.getTime()) ? new Date(now) : from, Number.isNaN(to.getTime()) ? new Date(now + 31 * DAY_MS) : to);
  } catch {
    throw new ServiceCallError(`${service} didn't answer with an iCalendar feed.`);
  }
}
