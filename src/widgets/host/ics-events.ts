/**
 * Purpose: Turns an iCalendar (.ics) feed into a plain list of events for a date range, on the server.
 * Responsibilities: Parse the feed (time zones included), expand recurring events (RRULE, RDATE, EXDATE and changed
 *                   occurrences), keep the occurrences that overlap the range, and give each a uid, summary, start, end,
 *                   all-day flag and location. Caps the work so a hostile feed can't keep the server busy.
 * Public APIs: icsEvents, IcsEvent, MAX_ICS_EVENTS
 * Dependencies: ical.js (MPL-2.0)
 * Notes: No widget code runs here: this is the host's own parser, and the widget only gets the projected list.
 *        All-day events have date-only start and end ("2030-01-02"); timed ones are ISO instants in UTC, except floating
 *        times (no time zone), which stay local ("2030-01-02T09:00:00") for the viewer's browser to place, so the
 *        server's own time zone never matters. A floating time's range check uses the server's zone: hours at most.
 *        Each feed's VTIMEZONEs apply to that feed only.
 */
import ICAL from "ical.js";

export const MAX_ICS_EVENTS = 1000;
/** Occurrences looked at per recurring event, at most (an endless daily rule stops here). */
const MAX_STEPS = 5000;

/** ical.js's typings say these are never null, but at run time they are: say so here. */
const recurrenceIdOf = (event: ICAL.Event): ICAL.Time | null => event.recurrenceId;
interface OccurrenceDetails {
  readonly item: ICAL.Event;
  readonly startDate: ICAL.Time;
  readonly endDate: ICAL.Time;
}

export interface IcsEvent {
  readonly uid: string;
  readonly summary: string;
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly location: string | null;
}

/** Throws a plain Error when the text isn't an iCalendar feed. */
export function icsEvents(text: string, from: Date, to: Date): IcsEvent[] {
  // ical.js keeps time zones in one registry for the whole process: each feed's own are registered only while it's
  // read (synchronously, so no other feed can see them), so one feed can't redefine another's zones.
  ICAL.TimezoneService.reset();
  try {
    return readFeed(text, from, to);
  } finally {
    ICAL.TimezoneService.reset();
  }
}

/**
 * A time as the widget gets it: a date for all-day events; for a floating time (no time zone: "9:00 wherever you
 * are"), the local date-time without an offset, which the viewer's browser reads in its own zone; otherwise an
 * instant in UTC.
 */
function timeText(time: ICAL.Time): string {
  if (time.isDate) {
    return time.toString();
  }
  const zone = time.zone as ICAL.Timezone | null | undefined;
  return zone == null || zone === ICAL.Timezone.localTimezone || zone.tzid === "floating" ? time.toString() : time.toJSDate().toISOString();
}

function readFeed(text: string, from: Date, to: Date): IcsEvent[] {
  const root = new ICAL.Component(ICAL.parse(text) as unknown[]);
  if (root.name !== "vcalendar") {
    throw new Error("not an iCalendar feed");
  }
  for (const zone of root.getAllSubcomponents("vtimezone")) {
    ICAL.TimezoneService.register(new ICAL.Timezone(zone));
  }
  const vevents = root.getAllSubcomponents("vevent").map((component) => new ICAL.Event(component));
  const bases = vevents.filter((event) => recurrenceIdOf(event) === null);
  for (const exception of vevents.filter((event) => recurrenceIdOf(event) !== null)) {
    bases.find((base) => base.uid === exception.uid)?.relateException(exception);
  }
  const out: IcsEvent[] = [];
  const add = (event: ICAL.Event, start: ICAL.Time, end: ICAL.Time): void => {
    const startDate = start.toJSDate();
    const endDate = end.toJSDate();
    if (endDate.getTime() <= from.getTime() && startDate.getTime() < from.getTime() || startDate.getTime() >= to.getTime()) {
      return;
    }
    const allDay = start.isDate;
    out.push({
      uid: `${event.uid}${event.isRecurring() ? `@${start.toString()}` : ""}`,
      summary: event.summary,
      start: timeText(start),
      end: timeText(end),
      allDay,
      location: event.location === "" ? null : event.location,
    });
  };
  for (const event of bases) {
    if (out.length >= MAX_ICS_EVENTS) {
      break;
    }
    if (!event.isRecurring()) {
      add(event, event.startDate, event.endDate);
      continue;
    }
    const iterator = event.iterator();
    for (let step = 0; step < MAX_STEPS && out.length < MAX_ICS_EVENTS; step += 1) {
      const next = iterator.next() as ICAL.Time | null | undefined;
      // Done: the iterator answers null or undefined depending on the rule.
      if (next == null || next.toJSDate().getTime() >= to.getTime()) {
        break;
      }
      const details = event.getOccurrenceDetails(next) as unknown as OccurrenceDetails;
      add(details.item, details.startDate, details.endDate);
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
