// Database queries for team calendar. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, count, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { calendarEvents: events, projects, recurringTasks } = schema;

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

export function selectEvents(tx: Tx, orgId: string, projectId: string, from: string, to: string) {
  return tx.select(shown).from(events)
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
  return tx.select({ ...shown, projectId: events.projectId }).from(events)
    .where(and(eq(events.id, eventId), eq(events.organizationId, orgId)));
}

export function setGoogleEvent(tx: Tx, orgId: string, eventId: string, googleEventId: string) {
  return tx.update(events).set({ googleEventId }).where(and(eq(events.id, eventId), eq(events.organizationId, orgId))).returning({ id: events.id });
}

export function deleteEventById(tx: Tx, orgId: string, eventId: string) {
  return tx.delete(events).where(and(eq(events.id, eventId), eq(events.organizationId, orgId))).returning({ id: events.id });
}
