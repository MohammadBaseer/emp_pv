// What the team calendar shows: every source (team events, Google, due tasks, recurring work) as one kind of item, and the date helpers.
import type { EventKind, TeamEvent } from "@/lib/inbox-calendar";

export type Source = "team" | "google" | "task" | "recurring" | "sprint";

export interface Item {
  key: string;
  source: Source;
  title: string;
  /** The day it is shown on, YYYY-MM-DD in the viewer's own calendar. */
  day: string;
  kind: EventKind;
  /** Both for a timed item; an all-day item has neither. */
  start: Date | null;
  end: Date | null;
  location?: string | null;
  description?: string | null;
  /** The id of a team event, when it can be opened and changed. */
  eventId?: string;
  synced?: boolean;
  createdBy?: TeamEvent["createdBy"];
  task?: TeamEvent["task"];
  isPrivate?: boolean;
  href?: string;
}

export const KINDS: { kind: EventKind; label: string }[] = [
  { kind: "meeting", label: "Meeting" },
  { kind: "event", label: "Event" },
  { kind: "task", label: "Task" },
  { kind: "deadline", label: "Deadline" },
  { kind: "call", label: "Call" },
  { kind: "reminder", label: "Reminder" },
];
/** The kinds that have their own chip; the others are behind "More". */
export const MAIN_KINDS: EventKind[] = ["meeting", "event", "task", "deadline"];

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const parseDay = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const sameDay = (a: Date, b: Date) => isoDay(a) === isoDay(b);
export const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

export const clock = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** The days a view needs from the server: always inside the 62 days it allows. */
export function rangeFor(view: View, anchor: Date): { from: Date; to: Date } {
  if (view === "agenda") return { from: anchor, to: addDays(anchor, 41) };
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const from = mondayOf(first);
  return { from, to: addDays(from, 41) };
}
export type View = "month" | "week" | "day" | "agenda";

/** All-day items first, then by time, then by title. */
export function byTime(a: Item, b: Item) {
  if (!a.start !== !b.start) return a.start ? 1 : -1;
  return (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0) || a.title.localeCompare(b.title);
}

/** Side-by-side lanes for timed items that overlap, so that none hides another. */
export function lanes(items: Item[]): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>();
  const sorted = items.filter((i) => i.start && i.end).sort(byTime);
  let group: Item[] = [];
  let groupEnd = 0;
  const flush = () => {
    const ends: number[] = [];
    const placed = group.map((i) => {
      let lane = ends.findIndex((e) => e <= i.start!.getTime());
      if (lane < 0) lane = ends.length;
      ends[lane] = i.end!.getTime();
      return { key: i.key, lane };
    });
    for (const p of placed) out.set(p.key, { lane: p.lane, of: ends.length });
    group = [];
  };
  for (const i of sorted) {
    if (group.length && i.start!.getTime() >= groupEnd) flush();
    group.push(i);
    groupEnd = Math.max(groupEnd, i.end!.getTime());
  }
  flush();
  return out;
}

/** "5 min ago" and so on, for the time of the last load. */
export function ago(at: Date, now: Date) {
  const minutes = Math.max(0, Math.round((now.getTime() - at.getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}
