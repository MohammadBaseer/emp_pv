// The team calendar: events people add, and when recurring tasks will be made. (Due dates come with the tasks.)
import { withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { nextRun } from "../services/recurring.service.js";
import type { Calendar } from "../integrations/calendar.js";
import { GoogleError, type Google } from "../integrations/google-api.js";
import { projectGoogleConnected, projectGoogleToken } from "../models/google-connections.model.js";
import type { Vault } from "../utils/vault.js";
import { googleEventDays } from "../services/team-calendar.service.js";
import { findProject, selectEvents, selectActiveRules, selectGoogleEventIds, lockProject, countEvents, insertEvent, findEvent, setGoogleEvent, deleteEventById } from "../models/team-calendar.model.js";

/** What it takes to put an event in the project's Google Calendar. */
export interface CalendarGoogle {
  vault: Vault | undefined;
  google: Google;
  calendar: Calendar;
}

/** Only an admin or owner may change something outside Uswah, so only they may add or delete an event in Google Calendar. */
const mayUseGoogle = (role: string) => role === "admin" || role === "owner";

const MAX_EVENTS = 1_000;

/** A month view shows six weeks; a little more is allowed. */
const MAX_DAYS = 62;

const DAY_MS = 86_400_000;

/** How many events one month view asks Google for, and how many shown days it may make. */
const GOOGLE_EVENTS = 250;
const MAX_SHOWN = 600;

const range = z.strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine((r) => r.to >= r.from, "The end is before the start")
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / DAY_MS <= MAX_DAYS, `At most ${MAX_DAYS} days at a time`);

// `google`: also make the event in the project's Google Calendar (an all-day event, nobody invited). The person who ticks it approves it.
const newEvent = z.strictObject({ title: z.string().trim().min(1).max(200), day: z.iso.date(), google: z.boolean().optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function teamCalendarController(db: Db, { vault, google, calendar }: CalendarGoogle, now: () => Date = () => new Date()) {
  const getCalendar = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, range, req.query);
    if (!input) return;
    const found = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findProject(tx, orgId, projectId)).length) return null;
          return {
            events: await selectEvents(tx, orgId, projectId, input.from, input.to),
            rules: await selectActiveRules(tx, orgId, projectId),
            googleConnected: await projectGoogleConnected(tx, orgId, projectId, "calendar"),
          };
        })
      : null;
    if (!found) return notFound(res, "Project");
    // Only the future: what already happened shows as the tasks that were made.
    const start = new Date(Math.max(now().getTime(), Date.parse(`${input.from}T00:00:00Z`) - 1));
    const end = Date.parse(`${input.to}T00:00:00Z`) + DAY_MS;
    const scheduled: { ruleId: string; title: string; at: string; assigneeEmployeeId: string | null }[] = [];
    for (const rule of found.rules) {
      for (let at = nextRun(rule, start), n = 0; at.getTime() < end && n < MAX_DAYS; at = nextRun(rule, at), n++) {
        scheduled.push({ ruleId: rule.id, title: rule.title, at: at.toISOString(), assigneeEmployeeId: rule.assigneeEmployeeId });
      }
    }
    res.json({ events: found.events.map(({ googleEventId, ...event }) => ({ ...event, synced: !!googleEventId })), google: { connected: found.googleConnected, canUse: mayUseGoogle(res.locals.role), canSee: mayUseGoogle(res.locals.role) }, scheduled: scheduled.sort((a, b) => a.at.localeCompare(b.at)) });
  };

  // Read only: what is in the project's Google Calendar for the days on screen. Nothing is copied here. A failure of Google must not
  // break the team calendar, so it comes back as `error` and the page goes on without these events.
  const getGoogleEvents = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, range, req.query);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const found = await withOrg(db, orgId, async (tx) => {
      if (!(await findProject(tx, orgId, projectId)).length) return null;
      return {
        refresh: vault ? await projectGoogleToken(tx, vault, orgId, projectId, "calendar") : undefined,
        ours: new Set((await selectGoogleEventIds(tx, orgId, projectId)).map((r) => r.googleEventId)),
      };
    });
    if (!found) return notFound(res, "Project");
    if (!found.refresh) return res.json({ connected: false, events: [] });
    // The Google app can be removed after the project connected.
    if (!(await google.configured())) return res.json({ connected: true, events: [], error: "Google Calendar could not be read right now" });
    try {
      // A day more on each side, because an event is read in the time zone it was made in.
      const asked = await calendar.between(await google.accessToken(found.refresh), new Date(Date.parse(`${input.from}T00:00:00Z`) - DAY_MS), new Date(Date.parse(`${input.to}T00:00:00Z`) + 2 * DAY_MS), GOOGLE_EVENTS);
      const shown: { id: string; title: string; day: string }[] = [];
      for (const item of asked.items) {
        // Made from here: already on the team calendar.
        if (found.ours.has(item.id)) continue;
        // Written by others in Google: only ever shown as text. A private event shows no title.
        const title = item.private ? "Private event" : item.title.replace(/\s+/g, " ").slice(0, 200);
        for (const day of googleEventDays(item.start, item.end, input.from, input.to)) shown.push({ id: `${item.id}:${day}`, title, day });
      }
      res.json({ connected: true, events: shown.slice(0, MAX_SHOWN), more: asked.more || shown.length > MAX_SHOWN });
    } catch (error) {
      if (!(error instanceof GoogleError)) throw error;
      // Only a connection that Google no longer accepts says what to do; anything else is a fixed sentence, not Google's own words.
      res.json({ connected: true, events: [], error: error.code === "invalid_grant" ? error.message : "Google Calendar could not be read right now" });
    }
  };

  const addEvent = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newEvent, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const { google: toGoogle, ...fields } = input;
    if (toGoogle && !mayUseGoogle(res.locals.role)) return sendError(res, 403, "forbidden", "Only an admin or owner can add an event to Google Calendar");
    const outcome = await withOrg(db, orgId, async (tx) => {
      const [project] = await lockProject(tx, orgId, projectId);
      if (!project) return { ok: false as const, respond: () => notFound(res, "Project") };
      const [{ total }] = await countEvents(tx, orgId, projectId);
      if (total >= MAX_EVENTS) return { ok: false as const, respond: () => sendError(res, 409, "conflict", `A project can have ${MAX_EVENTS} events. Delete old ones first.`) };
      const refresh = toGoogle && vault ? await projectGoogleToken(tx, vault, orgId, projectId, "calendar") : undefined;
      if (toGoogle && !refresh) return { ok: false as const, respond: () => sendError(res, 409, "conflict", "Google Calendar is not connected for this project. Connect it on Integration Tools first.") };
      const [created] = await insertEvent(tx, orgId, projectId, fields, res.locals.user.id);
      return { ok: true as const, created, refresh };
    });
    if (!outcome.ok) return outcome.respond();
    const { created, refresh } = outcome;
    if (!refresh) return res.status(201).json({ ...created, synced: false });
    // The event is kept here even if Google says no: the person is told. Our own id for the Google event (the id here without
    // dashes) is known before the call, so an event that may have reached Google can be removed again if anything goes wrong.
    const forGoogle = created.id.replaceAll("-", "");
    let token: string | undefined;
    let reached = false;
    try {
      token = await google.accessToken(refresh);
      reached = true;
      const googleEventId = await calendar.createAllDay(token, { id: forGoogle, ...fields });
      const [saved] = await withOrg(db, orgId, (tx) => setGoogleEvent(tx, orgId, created.id, googleEventId));
      if (!saved) {
        // Deleted here meanwhile: it must not stay in Google.
        await calendar.remove(token, googleEventId).catch(() => undefined);
        return res.status(201).json({ ...created, synced: false });
      }
      res.status(201).json({ ...created, synced: true });
    } catch (error) {
      // The request may have reached Google (a timeout) or the database failed after it did: take the event back out, best effort.
      if (token && reached && (!(error instanceof GoogleError) || error.unsure)) await calendar.remove(token, forGoogle).catch(() => undefined);
      if (!(error instanceof GoogleError)) throw error;
      res.status(201).json({ ...created, synced: false, googleError: error.unsure ? `${error.message}. Check Google Calendar: the event may or may not have been made there.` : error.message });
    }
  };

  const deleteEvent = async (req: Request, res: Response) => {
    const { orgId, eventId } = req.params as { orgId: string; eventId: string };
    // `?keepInGoogle=1`: delete it here only, when Google cannot be asked (it keeps refusing). An admin or owner chooses this knowingly.
    const keepInGoogle = req.query.keepInGoogle === "1";
    const [event] = isId(eventId) ? await withOrg(db, orgId, (tx) => findEvent(tx, orgId, eventId)) : [];
    if (!event) return notFound(res, "Event");
    if (event.googleEventId) {
      if (!mayUseGoogle(res.locals.role)) return sendError(res, 403, "forbidden", "Only an admin or owner can delete an event that is in Google Calendar");
      const refresh = vault ? await withOrg(db, orgId, (tx) => projectGoogleToken(tx, vault, orgId, event.projectId, "calendar")) : undefined;
      // Without a connection (or when asked to keep it) there is nothing to ask Google; the event stays there and is only removed here.
      if (refresh && !keepInGoogle) {
        try {
          await calendar.remove(await google.accessToken(refresh), event.googleEventId);
        } catch (error) {
          if (!(error instanceof GoogleError)) throw error;
          // A connection that was revoked cannot remove anything, and must not keep the event here forever.
          if (error.code !== "invalid_grant") return sendError(res, 502, "google_error", `${error.message}. The event was not deleted.`);
        }
      }
    }
    const [gone] = await withOrg(db, orgId, (tx) => deleteEventById(tx, orgId, eventId));
    if (!gone) return notFound(res, "Event");
    // Say so when it is still in Google, instead of leaving the person to think it is gone from there too.
    if (event.googleEventId && (keepInGoogle || !(vault && (await withOrg(db, orgId, (tx) => projectGoogleToken(tx, vault, orgId, event.projectId, "calendar")))))) {
      return res.status(200).json({ notice: "Removed here only. The event is still in Google Calendar: delete it there yourself." });
    }
    res.status(204).end();
  };

  return { getCalendar, getGoogleEvents, addEvent, deleteEvent };
}
