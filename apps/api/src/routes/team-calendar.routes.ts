// Team calendar: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { teamCalendarController, type CalendarGoogle } from "../controllers/team-calendar.controller.js";

export function teamCalendarRoutes(db: Db, googleCalendar: CalendarGoogle, now: () => Date = () => new Date()) {
  const router = Router();
  const controller = teamCalendarController(db, googleCalendar, now);

  const base = "/orgs/:orgId/projects/:projectId";
  router.get(`${base}/calendar`, requireRole(db, "viewer"), controller.getCalendar);
  // What is in the project's Google Calendar, read only. Admins and owners, who control the connection: the connected calendar is one
  // person's, and holds things that were never meant for the whole team.
  router.get(`${base}/calendar/google`, requireRole(db, "admin"), controller.getGoogleEvents);
  router.post(`${base}/calendar-events`, requireRole(db, "member"), controller.addEvent);
  router.put("/orgs/:orgId/calendar-events/:eventId", requireRole(db, "member"), controller.updateEvent);
  router.delete("/orgs/:orgId/calendar-events/:eventId", requireRole(db, "member"), controller.deleteEvent);

  return router;
}
