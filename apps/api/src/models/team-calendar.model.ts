// Database queries for team calendar. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, count, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { calendarEvents: events, projects, recurringTasks, aiEmployees, users, tasks } = schema;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

/** What a person sees of an event, and what is needed to show it. */
const shown = { id: events.id, title: events.title, day: events.day, kind: events.kind, startsAt: events.startsAt, endsAt: events.endsAt, description: events.description, location: events.location, googleEventId: events.googleEventId };

/** The values of an event that a person can set. */
export interface EventValues {
  title: string;
  day: string;
  kind: string;
  startsAt: Date | null;
  endsAt: Date | null;
  description: string | null;
  location: string | null;
}

/** An event made by an AI employee, after a person approved it: who made it, and for which task. */
export function insertEmployeeEvent(tx: Tx, orgId: string, input: { projectId: string; taskId: string; employeeId: string; googleEventId: string; values: EventValues }) {
  const { values, employeeId, ...rest } = input;
  return tx.insert(events).values({ ...values, ...rest, createdByEmployeeId: employeeId, organizationId: orgId }).returning({ id: events.id });
}

/** The events of the days on screen, with who made each one and the task it came from (when that still exists). */
export function selectEvents(tx: Tx, orgId: string, projectId: string, from: string, to: string) {
  return tx.select({ ...shown, employeeId: aiEmployees.id, employeeName: aiEmployees.name, personName: users.name, linkedTaskId: tasks.id, linkedTaskTitle: tasks.title }).from(events)
    .leftJoin(aiEmployees, and(eq(aiEmployees.id, events.createdByEmployeeId), eq(aiEmployees.organizationId, orgId)))
    .leftJoin(users, eq(users.id, events.createdByUserId))
    .leftJoin(tasks, and(eq(tasks.id, events.taskId), eq(tasks.organizationId, orgId)))
    .where(and(eq(events.projectId, projectId), eq(events.organizationId, orgId), gte(events.day, from), lte(events.day, to)))
    .orderBy(asc(events.day), asc(events.createdAt));
}

export function selectActiveRules(tx: Tx, orgId: string, projectId: string) {
  return tx.select().from(recurringTasks).where(and(eq(recurringTasks.projectId, projectId), eq(recurringTasks.organizationId, orgId), eq(recurringTasks.enabled, true)));
}

export function lockProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");
}

export function countEvents(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ total: count() }).from(events).where(and(eq(events.projectId, projectId), eq(events.organizationId, orgId)));
}

export function insertEvent(tx: Tx, orgId: string, projectId: string, input: EventValues, userId: string) {
  return tx.insert(events).values({ ...input, organizationId: orgId, projectId, createdByUserId: userId }).returning(shown);
}

/** `onlyHere`: only an event that is not in Google (a member's edit, which must not land on an event an admin has synced meanwhile). */
export function updateEventValues(tx: Tx, orgId: string, eventId: string, values: EventValues, onlyHere = false) {
  return tx.update(events).set(values).where(and(eq(events.id, eventId), eq(events.organizationId, orgId), onlyHere ? isNull(events.googleEventId) : undefined)).returning(shown);
}

/** The Google ids of the events made from here, so that they are not shown a second time as Google's own. */
export function selectGoogleEventIds(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ googleEventId: events.googleEventId }).from(events)
    .where(and(eq(events.projectId, projectId), eq(events.organizationId, orgId), isNotNull(events.googleEventId)));
}

export function findEvent(tx: Tx, orgId: string, eventId: string) {
  return tx.select({ ...shown, projectId: events.projectId, createdByEmployeeId: events.createdByEmployeeId }).from(events)
    .where(and(eq(events.id, eventId), eq(events.organizationId, orgId)));
}

export function setGoogleEvent(tx: Tx, orgId: string, eventId: string, googleEventId: string) {
  return tx.update(events).set({ googleEventId }).where(and(eq(events.id, eventId), eq(events.organizationId, orgId))).returning({ id: events.id });
}

export function deleteEventById(tx: Tx, orgId: string, eventId: string) {
  return tx.delete(events).where(and(eq(events.id, eventId), eq(events.organizationId, orgId))).returning({ id: events.id });
}
