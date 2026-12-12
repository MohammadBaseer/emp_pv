// Google Calendar for an employee: read the next events of the primary calendar, and create one event after a person
// approves it. The employee's own refresh token is used (see models/google-connections.model.ts); nothing here keeps a secret.
import { GoogleError, type Google } from "./google-api.js";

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
  id?: string;
  visibility?: string;
  summary?: string;
  location?: string;
  description?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

/** What the team calendar keeps of an event, as Google needs it. */
export interface TeamEvent {
  title: string;
  /** The day, YYYY-MM-DD. */
  day: string;
  /** Both, as ISO date-times, for a timed event; neither for an all-day one. */
  start: string | null;
  end: string | null;
  description: string | null;
  location: string | null;
}

/** Null clears what the other kind of event would have, so that a change from all-day to timed (or back) is complete. */
function teamEventBody(event: TeamEvent) {
  const next = new Date(Date.parse(`${event.day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return {
    summary: event.title,
    description: event.description ?? "",
    location: event.location ?? "",
    start: event.start && event.end ? { dateTime: event.start, date: null } : { date: event.day, dateTime: null },
    end: event.start && event.end ? { dateTime: event.end, date: null } : { date: next, dateTime: null },
  };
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
    /** The events that touch a stretch of time, soonest first, for showing on a calendar. `more`: Google has more than `limit`. */
    async between(accessToken: string, from: Date, until: Date, limit: number) {
      const answer = await google.call<{ items?: Item[]; nextPageToken?: string }>(`${base}?${new URLSearchParams({
        timeMin: from.toISOString(), timeMax: until.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: String(limit),
      })}`, google.authed(accessToken));
      const items = (answer.items ?? []).map((i) => ({
        id: i.id ?? "",
        title: i.summary ?? "(no title)",
        start: i.start?.dateTime ?? i.start?.date ?? "",
        end: i.end?.dateTime ?? i.end?.date ?? "",
        private: i.visibility === "private" || i.visibility === "confidential",
      }));
      return { items, more: !!answer.nextPageToken };
    },
    /** Creates one event on the primary calendar, without inviting anyone, and returns a link to it and its id. */
    async create(accessToken: string, event: CalendarEvent) {
      const made = await google.call<{ htmlLink?: string; id: string }>(`${base}?sendUpdates=none`, google.authed(accessToken, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          summary: event.title, description: event.description, location: event.location,
          start: { dateTime: event.start }, end: { dateTime: event.end },
        }),
      }));
      return { link: made.htmlLink ?? "https://calendar.google.com/calendar", id: made.id };
    },
    /**
     * Creates an event of the team calendar on the primary calendar, without inviting anyone: an all-day event (a plain day) or,
     * with `start` and `end`, a timed one. The id is ours (letters a to v and digits), so that the event is known even if the
     * answer never arrives.
     */
    async createTeamEvent(accessToken: string, event: { id: string } & TeamEvent) {
      const made = await google.call<{ id: string }>(`${base}?sendUpdates=none`, google.authed(accessToken, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: event.id, ...teamEventBody(event) }),
      }));
      return made.id;
    },
    /** Changes an event made by createTeamEvent. Everything is sent, so a timed event can become all-day and the other way round. */
    async updateTeamEvent(accessToken: string, eventId: string, event: TeamEvent) {
      await google.call(`${base}/${encodeURIComponent(eventId)}?sendUpdates=none`, google.authed(accessToken, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(teamEventBody(event)),
      }));
    },
    /** Removes an event made by createAllDay. An event that is already gone counts as removed. */
    async remove(accessToken: string, eventId: string) {
      try {
        await google.call(`${base}/${encodeURIComponent(eventId)}?sendUpdates=none`, google.authed(accessToken, { method: "DELETE" }));
      } catch (error) {
        if (!(error instanceof GoogleError && error.code === "not_found")) throw error;
      }
    },
  };
}
export type Calendar = ReturnType<typeof createCalendar>;
