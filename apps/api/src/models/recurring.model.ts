// Database queries for recurring. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, desc, eq, lte, sql } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, projects, recurringTasks, tasks } = schema;

export function findEmployeeInProject(tx: Tx, orgId: string, projectId: string, employeeId: string) {
  return tx.select({ status: aiEmployees.status }).from(aiEmployees)
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)));
}

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectRules(tx: Tx, orgId: string, projectId: string) {
  return tx.select().from(recurringTasks).where(and(eq(recurringTasks.organizationId, orgId), eq(recurringTasks.projectId, projectId))).orderBy(asc(recurringTasks.createdAt));
}

export function findProjectState(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ archivedAt: projects.archivedAt }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function countRules(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ n: sql<number>`count(*)::int` }).from(recurringTasks).where(and(eq(recurringTasks.organizationId, orgId), eq(recurringTasks.projectId, projectId)));
}

export function insertRule(tx: Tx, orgId: string, projectId: string, input: Omit<typeof recurringTasks.$inferInsert, "organizationId" | "projectId" | "createdByUserId" | "nextRunAt">, userId: string, nextRunAt: Date) {
  return tx.insert(recurringTasks).values({
      ...input, organizationId: orgId, projectId, createdByUserId: userId, nextRunAt: nextRunAt,
    }).returning();
}

export function lockRule(tx: Tx, orgId: string, ruleId: string) {
  return tx.select().from(recurringTasks).where(and(eq(recurringTasks.id, ruleId), eq(recurringTasks.organizationId, orgId))).for("update");
}

export function updateRuleById(tx: Tx, orgId: string, ruleId: string, input: Partial<typeof recurringTasks.$inferInsert>, schedule: { nextRunAt?: Date }) {
  return tx.update(recurringTasks)
    .set({ ...input, ...schedule, updatedAt: new Date() })
    .where(and(eq(recurringTasks.id, ruleId), eq(recurringTasks.organizationId, orgId))).returning();
}

export function deleteRuleById(tx: Tx, orgId: string, ruleId: string) {
  return tx.delete(recurringTasks).where(and(eq(recurringTasks.id, ruleId), eq(recurringTasks.organizationId, orgId))).returning({ id: recurringTasks.id });
}

export function selectDueRules(tx: Tx, now: Date) {
  return tx.select({ id: recurringTasks.id, organizationId: recurringTasks.organizationId }).from(recurringTasks)
    .where(and(eq(recurringTasks.enabled, true), lte(recurringTasks.nextRunAt, now))).orderBy(asc(recurringTasks.nextRunAt)).limit(100);
}

export function lockDueRule(tx: Tx, orgId: string, id: string) {
  return tx.select().from(recurringTasks).where(and(eq(recurringTasks.id, id), eq(recurringTasks.organizationId, orgId))).for("update");
}

export function advanceRule(tx: Tx, orgId: string, id: string, now: Date, nextRunAt: Date) {
  return tx.update(recurringTasks).set({ lastRunAt: now, nextRunAt: nextRunAt }).where(and(eq(recurringTasks.id, id), eq(recurringTasks.organizationId, orgId)));
}

export function findProjectArchived(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ archivedAt: projects.archivedAt }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function findEmployeeStatus(tx: Tx, orgId: string, employeeId: string) {
  return tx.select({ status: aiEmployees.status }).from(aiEmployees).where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId)));
}

export function takeTaskNumber(tx: Tx, orgId: string, projectId: string) {
  return tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` })
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).returning({ next: projects.nextTaskNumber });
}

export function lastBacklogPosition(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
    .where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, projectId), eq(tasks.status, "backlog"))).orderBy(desc(tasks.sortOrder)).limit(1);
}

export function insertRecurringTask(tx: Tx, orgId: string, current: typeof recurringTasks.$inferSelect, number: number, assignee: string | null, sortOrder: number) {
  return tx.insert(tasks).values({
      organizationId: orgId, projectId: current.projectId, number: number, title: current.title, descriptionMd: current.descriptionMd,
      priority: current.priority, assigneeEmployeeId: assignee, createdByUserId: current.createdByUserId, sortOrder: sortOrder,
      labels: ["recurring"],
    }).returning();
}

export function findProjectKey(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ key: projects.key }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}
