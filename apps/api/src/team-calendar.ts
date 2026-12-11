// The team calendar: events people add, and when recurring tasks will be made. (Due dates come with the tasks.)
import { schema, withOrg } from "@uswah/db";
import { and, asc, count, eq, gte, lte } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import { nextRun } from "./recurring.js";

const { calendarEvents: events, projects, recurringTasks } = schema;

const MAX_EVENTS = 1_000;
/** A month view shows six weeks; a little more is allowed. */
const MAX_DAYS = 62;
const DAY_MS = 86_400_000;

const range = z.strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine((r) => r.to >= r.from, "The end is before the start")
  .refine((r) => (Date.parse(r.to) - Date.parse(r.from)) / DAY_MS <= MAX_DAYS, `At most ${MAX_DAYS} days at a time`);
const newEvent = z.strictObject({ title: z.string().trim().min(1).max(200), day: z.iso.date() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function teamCalendarRoutes(db: Db, now: () => Date = () => new Date()) {
  const router = Router();
  const base = "/orgs/:orgId/projects/:projectId";

  router.get(`${base}/calendar`, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, range, req.query);
    if (!input) return;
    const found = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)))).length) return null;
          return {
            events: await tx.select({ id: events.id, title: events.title, day: events.day }).from(events)
              .where(and(eq(events.projectId, projectId), eq(events.organizationId, orgId), gte(events.day, input.from), lte(events.day, input.to)))
              .orderBy(asc(events.day), asc(events.createdAt)),
            rules: await tx.select().from(recurringTasks).where(and(eq(recurringTasks.projectId, projectId), eq(recurringTasks.organizationId, orgId), eq(recurringTasks.enabled, true))),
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
    res.json({ events: found.events, scheduled: scheduled.sort((a, b) => a.at.localeCompare(b.at)) });
  });

  router.post(`${base}/calendar-events`, requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newEvent, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");
      if (!project) return () => notFound(res, "Project");
      const [{ total }] = await tx.select({ total: count() }).from(events).where(and(eq(events.projectId, projectId), eq(events.organizationId, orgId)));
      if (total >= MAX_EVENTS) return () => sendError(res, 409, "conflict", `A project can have ${MAX_EVENTS} events. Delete old ones first.`);
      const [created] = await tx.insert(events).values({ ...input, organizationId: orgId, projectId, createdByUserId: res.locals.user.id })
        .returning({ id: events.id, title: events.title, day: events.day });
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  });

  router.delete("/orgs/:orgId/calendar-events/:eventId", requireRole(db, "member"), async (req, res) => {
    const { orgId, eventId } = req.params as { orgId: string; eventId: string };
    const [gone] = isId(eventId)
      ? await withOrg(db, orgId, (tx) => tx.delete(events).where(and(eq(events.id, eventId), eq(events.organizationId, orgId))).returning({ id: events.id }))
      : [];
    if (!gone) return notFound(res, "Event");
    res.status(204).end();
  });

  return router;
}
