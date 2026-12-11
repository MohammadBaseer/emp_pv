// Google Calendar for an employee: read the next events of the primary calendar, and create one event after a person
// approves it. The employee's own refresh token is used (see models/google-connections.model.ts); nothing here keeps a secret.
import type { Google } from "./google-api.js";

/** One permission covers reading and creating events. */
export const CALENDAR_SCOPES = ["https://www.googleapis.com/auth/calendar.events"];

export interface CalendarEvent {
  title: string;
  /** Date and time with an offset, or a plain date for an all-day event. */
  start: string;
  end: string;
  location: string;
  description: string;
}

interface Item {
  summary?: string;
  location?: string;
  description?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export function createCalendar(google: Google) {
  const base = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  return {
    /** The next events that start within `days` days, soonest first, and the calendar's time zone. */
    async upcoming(accessToken: string, from: Date, days: number, limit: number) {
      const until = new Date(from.getTime() + days * 86_400_000);
      const answer = await google.call<{ timeZone?: string; items?: Item[] }>(`${base}?${new URLSearchParams({
        timeMin: from.toISOString(), timeMax: until.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: String(limit),
      })}`, google.authed(accessToken));
      const events: CalendarEvent[] = (answer.items ?? []).map((i) => ({
        title: i.summary ?? "(no title)",
        start: i.start?.dateTime ?? i.start?.date ?? "",
        end: i.end?.dateTime ?? i.end?.date ?? "",
        location: i.location ?? "",
        description: i.description ?? "",
      }));
      return { timeZone: answer.timeZone ?? "UTC", events };
    },
    /** Creates one event on the primary calendar, without inviting anyone, and returns a link to it. */
    async create(accessToken: string, event: CalendarEvent) {
      const made = await google.call<{ htmlLink?: string; id: string }>(`${base}?sendUpdates=none`, google.authed(accessToken, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          summary: event.title, description: event.description, location: event.location,
          start: { dateTime: event.start }, end: { dateTime: event.end },
        }),
      }));
      return made.htmlLink ?? "https://calendar.google.com/calendar";
    },
  };
}
export type Calendar = ReturnType<typeof createCalendar>;
