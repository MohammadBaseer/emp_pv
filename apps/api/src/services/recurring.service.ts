

export interface Schedule {
  frequency: string;
  hour: number;
  minute: number;
  /** 0 = Monday … 6 = Sunday; weekly only. */
  weekday: number | null;
  /** 1 to 28; monthly only. */
  dayOfMonth: number | null;
  timezone: string;
}

/** The zone's offset from UTC at an instant, in milliseconds. */
export function offsetAt(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant at which a wall clock in `zone` shows this date and time. A time that does not exist (clocks jump forward) moves forward. */
export function instantOf(zone: string, year: number, month: number, day: number, hour: number, minute: number): Date {
  const wall = Date.UTC(year, month, day, hour, minute);
  let guess = wall - offsetAt(zone, new Date(wall));
  guess = wall - offsetAt(zone, new Date(guess));
  return new Date(guess);
}

/** The first time after `after` at which the schedule fires. */
export function nextRun(schedule: Schedule, after: Date): Date {
  const local = new Date(after.getTime() + offsetAt(schedule.timezone, after));
  // Start from yesterday's local date: a firing a few hours ago in another zone's day can still be later than `after`.
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - 1);
  for (let i = 0; i < 800; i++) {
    const day = new Date(start + i * 86_400_000);
    const weekday = (day.getUTCDay() + 6) % 7;
    if (schedule.frequency === "weekly" && weekday !== schedule.weekday) continue;
    if (schedule.frequency === "monthly" && day.getUTCDate() !== schedule.dayOfMonth) continue;
    const at = instantOf(schedule.timezone, day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), schedule.hour, schedule.minute);
    if (at.getTime() > after.getTime()) return at;
  }
  throw new Error("No next run found");
}
