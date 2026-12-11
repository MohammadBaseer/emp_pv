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
