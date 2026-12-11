// The days a Google Calendar event covers, for showing it on the team calendar.
const DAY_MS = 86_400_000;

/** A day (YYYY-MM-DD) moved by some days. */
const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

/**
 * Every day from `from` to `to` that the event touches. `start` and `end` are what Google gives: a plain date for an all-day
 * event (its end is the day after the last day), or a date and time with an offset (read as the day it is where the event is).
 * An event that ends at midnight does not touch the day it ends on.
 */
export function googleEventDays(start: string, end: string, from: string, to: string, most = 100): string[] {
  // Dates come from outside: anything that is not a date is not shown.
  const date = /^\d{4}-\d{2}-\d{2}/;
  if (!date.test(start)) return [];
  if (!date.test(end)) end = start;
  const first = start.slice(0, 10);
  let last = (end || start).slice(0, 10);
  if (!start.includes("T")) last = shift(last, -1);
  else if (last > first && end.slice(11, 19) === "00:00:00") last = shift(last, -1);
  if (last < first) last = first;
  const days: string[] = [];
  for (let day = first < from ? from : first; day <= last && day <= to && days.length < most; day = shift(day, 1)) days.push(day);
  return days;
}

/** What an event is, for its colour and the filter on the page. */
export const EVENT_KINDS = ["meeting", "event", "call", "task", "deadline", "reminder"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

const MAX_HOURS = 24 * 7;

/**
 * A reason an event's times are not allowed, or null. A timed event has both a start and an end, the end after the start and not
 * more than a week later; the day it is kept under is the day where the person is, so it is within a day of the start.
 */
export function eventTimesProblem(day: string, start: string | null, end: string | null): string | null {
  if (!start && !end) return null;
  if (!start || !end) return "A timed event needs both a start and an end";
  const from = Date.parse(start);
  const until = Date.parse(end);
  if (!(until > from)) return "The event must end after it starts";
  if (until - from > MAX_HOURS * 3_600_000) return "The event is too long";
  if (Math.abs(Date.parse(`${day}T00:00:00Z`) - Date.parse(`${start.slice(0, 10)}T00:00:00Z`)) > 86_400_000) return "The start is not on the event's day";
  return null;
}
