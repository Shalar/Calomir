/**
 * Purpose: Unit tests for parsing iCalendar feeds into events.
 * Responsibilities: Timed and all-day events in range; weekly recurrences with an excluded date and a moved
 *                   occurrence; time zones (each feed's own only); floating times stay local; an endless rule stops;
 *                   non-feeds are refused.
 * Dependencies: vitest, src/widgets/host/ics-events
 */
import { describe, expect, it } from "vitest";
import { icsEvents } from "../../src/widgets/host/ics-events.js";

const feed = (body: string): string => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", body, "END:VCALENDAR"].join("\r\n");
const FROM = new Date("2030-01-01T00:00:00Z");
const TO = new Date("2030-02-01T00:00:00Z");

describe("iCalendar feeds", () => {
  it("lists timed and all-day events in the range", () => {
    const events = icsEvents(feed([
      "BEGIN:VEVENT", "UID:a", "SUMMARY:Dentist", "LOCATION:Main St", "DTSTART:20300110T090000Z", "DTEND:20300110T093000Z", "END:VEVENT",
      "BEGIN:VEVENT", "UID:b", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20300115", "DTEND;VALUE=DATE:20300116", "END:VEVENT",
      "BEGIN:VEVENT", "UID:c", "SUMMARY:Too late", "DTSTART:20300310T090000Z", "DTEND:20300310T100000Z", "END:VEVENT",
    ].join("\r\n")), FROM, TO);
    expect(events).toEqual([
      { uid: "a", summary: "Dentist", start: "2030-01-10T09:00:00.000Z", end: "2030-01-10T09:30:00.000Z", allDay: false, location: "Main St" },
      { uid: "b", summary: "Holiday", start: "2030-01-15", end: "2030-01-16", allDay: true, location: null },
    ]);
  });

  it("expands a weekly rule, skipping an excluded date and moving a changed one", () => {
    const events = icsEvents(feed([
      "BEGIN:VEVENT", "UID:w", "SUMMARY:Bins", "DTSTART:20300107T070000Z", "DTEND:20300107T071500Z", "RRULE:FREQ=WEEKLY;COUNT=4", "EXDATE:20300114T070000Z", "END:VEVENT",
      "BEGIN:VEVENT", "UID:w", "RECURRENCE-ID:20300121T070000Z", "SUMMARY:Bins (late)", "DTSTART:20300121T090000Z", "DTEND:20300121T091500Z", "END:VEVENT",
    ].join("\r\n")), FROM, TO);
    expect(events.map((event) => [event.summary, event.start])).toEqual([
      ["Bins", "2030-01-07T07:00:00.000Z"], ["Bins (late)", "2030-01-21T09:00:00.000Z"], ["Bins", "2030-01-28T07:00:00.000Z"],
    ]);
  });

  it("reads times in the feed's own time zone", () => {
    const events = icsEvents(feed([
      "BEGIN:VTIMEZONE", "TZID:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19701025T030000", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
      "BEGIN:DAYLIGHT", "DTSTART:19700329T020000", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT", "END:VTIMEZONE",
      "BEGIN:VEVENT", "UID:z", "SUMMARY:Call", "DTSTART;TZID=Europe/Berlin:20300110T100000", "DTEND;TZID=Europe/Berlin:20300110T110000", "END:VEVENT",
    ].join("\r\n")), FROM, TO);
    expect(events[0]?.start).toBe("2030-01-10T09:00:00.000Z");
  });

  it("leaves a floating time (no time zone) local, for the viewer's browser to place", () => {
    const events = icsEvents(feed([
      "BEGIN:VEVENT", "UID:f", "SUMMARY:Standup", "DTSTART:20300110T090000", "DTEND:20300110T091500", "END:VEVENT",
    ].join("\r\n")), FROM, TO);
    expect(events[0]).toMatchObject({ start: "2030-01-10T09:00:00", end: "2030-01-10T09:15:00", allDay: false });
  });

  it("applies a feed's time zones to that feed only", () => {
    // A feed defining "Europe/Berlin" as UTC+5 mustn't change how the next feed (with no definition of its own) reads it.
    const bogus = ["BEGIN:VTIMEZONE", "TZID:Europe/Berlin", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0500", "TZOFFSETTO:+0500", "END:STANDARD", "END:VTIMEZONE"];
    const first = icsEvents(feed([...bogus, "BEGIN:VEVENT", "UID:x", "SUMMARY:X", "DTSTART;TZID=Europe/Berlin:20300110T100000", "DTEND;TZID=Europe/Berlin:20300110T110000", "END:VEVENT"].join("\r\n")), FROM, TO);
    expect(first[0]?.start).toBe("2030-01-10T05:00:00.000Z");
    const second = icsEvents(feed(["BEGIN:VEVENT", "UID:y", "SUMMARY:Y", "DTSTART;TZID=Europe/Berlin:20300110T100000", "DTEND;TZID=Europe/Berlin:20300110T110000", "END:VEVENT"].join("\r\n")), FROM, TO);
    expect(second[0]?.start).not.toBe("2030-01-10T05:00:00.000Z");
  });

  it("stops an endless rule and refuses what isn't a feed", () => {
    const daily = icsEvents(feed(["BEGIN:VEVENT", "UID:d", "SUMMARY:Daily", "DTSTART:20000101T080000Z", "DTEND:20000101T081000Z", "RRULE:FREQ=DAILY", "END:VEVENT"].join("\r\n")), FROM, TO);
    expect(daily.length).toBeLessThanOrEqual(31);
    expect(() => icsEvents("<html>not a calendar</html>", FROM, TO)).toThrow();
  });
});
