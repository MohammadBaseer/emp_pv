// Database queries for inbox. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, approvals, inboxItems, memberships, projects, taskRuns, tasks, users } = schema;

export const mine = (orgId: string, userId: string) => and(eq(inboxItems.organizationId, orgId), eq(inboxItems.userId, userId));

export function selectInbox(tx: Tx, orgId: string, userId: string, limit: number) {
  return tx.select().from(inboxItems).where(mine(orgId, userId)).orderBy(desc(inboxItems.createdAt)).limit(limit);
}

export function countUnread(tx: Tx, orgId: string, userId: string) {
  return tx.select({ n: sql<number>`count(*)::int` }).from(inboxItems).where(and(mine(orgId, userId), isNull(inboxItems.readAt)));
}

export function markRead(tx: Tx, orgId: string, userId: string, ids: string[] | undefined) {
  return tx.update(inboxItems).set({ readAt: new Date() })
    .where(and(mine(orgId, userId), isNull(inboxItems.readAt), ids ? inArray(inboxItems.id, ids) : undefined));
}

export function insertItems(tx: Tx, orgId: string, items: Omit<typeof inboxItems.$inferInsert, "organizationId">[]) {
  return tx.insert(inboxItems).values(items.map((item) => ({ organizationId: orgId, ...item })));
}

export function dropOldItems(tx: Tx, orgId: string, userId: string, kept: number) {
  return tx.execute(sql`delete from inbox_items where organization_id = ${orgId} and user_id = ${userId} and id not in (
    select id from inbox_items where organization_id = ${orgId} and user_id = ${userId} order by created_at desc limit ${kept})`);
}

export function selectRunRequests(tx: Tx, orgId: string, runId: string, expired: string[] | undefined) {
  return tx.select({
      action: approvals.action, summary: approvals.summary, projectId: approvals.projectId, taskId: approvals.taskId,
      employee: aiEmployees.name, project: projects.name, key: projects.key, number: tasks.number, title: tasks.title,
    }).from(approvals)
      .innerJoin(aiEmployees, eq(aiEmployees.id, approvals.employeeId))
      .innerJoin(projects, eq(projects.id, approvals.projectId))
      .innerJoin(tasks, eq(tasks.id, approvals.taskId))
      .where(and(eq(approvals.organizationId, orgId), eq(approvals.runId, runId),
        expired ? and(eq(approvals.status, "expired"), inArray(approvals.id, expired)) : eq(approvals.status, "pending")));
}

export function selectActiveMembers(tx: Tx, orgId: string) {
  return tx.select({ userId: memberships.userId, role: memberships.role }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.organizationId, orgId), isNull(users.disabledAt)));
}

export function selectEndedRun(tx: Tx, orgId: string, runId: string) {
  return tx.select({
      status: taskRuns.status, startedBy: taskRuns.startedBy, error: taskRuns.error, employee: aiEmployees.name,
      projectId: tasks.projectId, taskId: tasks.id, key: projects.key, number: tasks.number, title: tasks.title, createdBy: tasks.createdByUserId,
    }).from(taskRuns)
      .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
      .innerJoin(aiEmployees, eq(aiEmployees.id, taskRuns.employeeId))
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(eq(taskRuns.id, runId), eq(taskRuns.organizationId, orgId)));
}

export function findEmployeeBudget(tx: Tx, orgId: string, employeeId: string) {
  return tx.select({ name: aiEmployees.name, budget: aiEmployees.monthlyBudgetCents, projectId: aiEmployees.projectId }).from(aiEmployees)
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId)));
}

export function selectActiveAdmins(tx: Tx, orgId: string) {
  return tx.select({ userId: memberships.userId, role: memberships.role }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.organizationId, orgId), isNull(users.disabledAt), inArray(memberships.role, ["owner", "admin"])));
}

export function selectToldAboutBudget(tx: Tx, orgId: string, title: string, since: Date) {
  return tx.select({ userId: inboxItems.userId }).from(inboxItems)
    .where(and(eq(inboxItems.organizationId, orgId), eq(inboxItems.kind, "budget_reached"), eq(inboxItems.title, title), gte(inboxItems.createdAt, since)));
}
