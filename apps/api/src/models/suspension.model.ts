// Database queries for suspension. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, count, desc, eq, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";

const { memberships, organizations, runJobs, sessions, taskRuns, tasks, users } = schema;

export function searchUsers(db: Db, like: string | undefined, input: { before?: string; limit: number }) {
  return db.select({ id: users.id, name: users.name, email: users.email, createdAt: users.createdAt, disabledAt: users.disabledAt, disabledReason: users.disabledReason })
    .from(users)
    .where(and(
      like ? or(ilike(users.name, like), ilike(sql`${users.email}::text`, like)) : undefined,
      input.before ? lt(users.createdAt, new Date(input.before)) : undefined,
    ))
    .orderBy(desc(users.createdAt)).limit(input.limit);
}

export function countMembershipsOf(tx: Tx, userIds: string[]) {
  return tx.select({ userId: memberships.userId, n: count() }).from(memberships)
      .where(inArray(memberships.userId, userIds)).groupBy(memberships.userId);
}

export function findUser(db: Db, userId: string) {
  return db.select({ id: users.id, email: users.email, disabledAt: users.disabledAt }).from(users).where(eq(users.id, userId));
}

export function updateUserDisabled(tx: Tx, userId: string, disable: boolean, reason: string | undefined) {
  return tx.update(users).set({ disabledAt: disable ? new Date() : null, disabledReason: disable ? (reason || null) : null }).where(eq(users.id, userId));
}

export function deleteSessions(tx: Tx, userId: string) {
  return tx.delete(sessions).where(eq(sessions.userId, userId));
}

export function lockOrganization(tx: Tx, orgId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
}

export function findOrganization(tx: Tx, own: SQL) {
  return tx.select({ name: organizations.name, status: organizations.status }).from(organizations).where(own);
}

export function updateOrganizationStatus(tx: Tx, own: SQL, status: "active" | "suspended", suspend: boolean, reason: string | undefined) {
  return tx.update(organizations).set({ status, suspendedAt: suspend ? new Date() : null, suspensionReason: suspend ? (reason || null) : null }).where(own);
}

export function cancelRunningRuns(tx: Tx, orgId: string) {
  return tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() })
    .where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.status, "running"))).returning({ taskId: taskRuns.taskId });
}

export function deleteRunJobs(tx: Tx, orgId: string) {
  return tx.delete(runJobs).where(eq(runJobs.organizationId, orgId));
}

export function returnTasksToTodo(tx: Tx, orgId: string, taskIds: string[]) {
  return tx.update(tasks).set({ status: "todo" })
    .where(and(eq(tasks.organizationId, orgId), inArray(tasks.id, taskIds), eq(tasks.status, "in_progress")));
}
