// Database queries for tasks. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, desc, eq, lt, ne, sql } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, memberships, projects, sprints, taskComments, tasks } = schema;

export const hasProject = async (tx: Tx, orgId: string, id: string) =>
  (await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))).length > 0;

export const find = async (tx: Tx, orgId: string, id: string) =>
  (await tx.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.organizationId, orgId))))[0];

/** A sprint can only be one of the task's own project. */
export const sprintInProject = async (tx: Tx, orgId: string, projectId: string, sprintId: string) =>
  (await tx.select({ id: sprints.id }).from(sprints).where(and(eq(sprints.id, sprintId), eq(sprints.organizationId, orgId), eq(sprints.projectId, projectId)))).length > 0;

/** Locks the project so that concurrent changes to its board order take turns. */
export const lockBoard = (tx: Tx, orgId: string, projectId: string) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");

export const lastPosition = async (tx: Tx, orgId: string, projectId: string, status: (typeof tasks.$inferSelect)["status"], excludeId?: string) => {
  const [last] = await tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
    .where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, projectId), eq(tasks.status, status), excludeId ? ne(tasks.id, excludeId) : undefined))
    .orderBy(desc(tasks.sortOrder)).limit(1);
  return (last?.sortOrder ?? 0) + 1;
};

export function findEmployeeInProject(tx: Tx, orgId: string, projectId: string, employeeId: string) {
  return tx.select().from(aiEmployees)
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)));
}

export function findMember(tx: Tx, orgId: string, userId: string) {
  return tx.select().from(memberships).where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId)));
}

export function selectTasks(tx: Tx, orgId: string, projectId: string, query: { status?: (typeof tasks.$inferSelect)["status"]; assigneeEmployeeId?: string }) {
  return tx.select().from(tasks)
    .where(and(
      eq(tasks.organizationId, orgId),
      eq(tasks.projectId, projectId),
      query.status ? eq(tasks.status, query.status) : undefined,
      query.assigneeEmployeeId ? eq(tasks.assigneeEmployeeId, query.assigneeEmployeeId) : undefined,
    ))
    .orderBy(asc(tasks.status), asc(tasks.sortOrder), asc(tasks.number));
}

export function takeTaskNumber(tx: Tx, orgId: string, projectId: string) {
  return tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` })
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).returning({ next: projects.nextTaskNumber });
}

export function insertTask(tx: Tx, orgId: string, projectId: string, input: Pick<typeof tasks.$inferInsert, "title" | "descriptionMd" | "priority" | "assigneeEmployeeId" | "assigneeUserId" | "dueAt" | "labels" | "sprintId">, number: number, userId: string, sortOrder: number) {
  return tx.insert(tasks).values({
      ...input, organizationId: orgId, projectId, number: number,
      createdByUserId: userId, sortOrder: sortOrder,
    }).returning();
}

export function updateTaskFields(tx: Tx, orgId: string, taskId: string, input: Partial<typeof tasks.$inferInsert>) {
  return tx.update(tasks).set(input).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId))).returning();
}

export function deleteTaskById(tx: Tx, orgId: string, taskId: string) {
  return tx.delete(tasks).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId))).returning({ id: tasks.id });
}

export function positionBefore(tx: Tx, orgId: string, projectId: string, status: (typeof tasks.$inferSelect)["status"], taskId: string, nextOrder: number) {
  return tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
    .where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, projectId), eq(tasks.status, status), ne(tasks.id, taskId), lt(tasks.sortOrder, nextOrder)))
    .orderBy(desc(tasks.sortOrder)).limit(1);
}

export function saveMove(tx: Tx, orgId: string, taskId: string, status: (typeof tasks.$inferSelect)["status"], sortOrder: number, completedAt: Date | null) {
  return tx.update(tasks).set({ status: status, sortOrder, completedAt }).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId))).returning();
}

export function selectComments(tx: Tx, orgId: string, taskId: string) {
  return tx.select().from(taskComments).where(and(eq(taskComments.taskId, taskId), eq(taskComments.organizationId, orgId))).orderBy(asc(taskComments.createdAt));
}

export function insertComment(tx: Tx, orgId: string, taskId: string, userId: string, bodyMd: string) {
  return tx.insert(taskComments)
    .values({ organizationId: orgId, taskId, authorUserId: userId, bodyMd: bodyMd })
    .returning();
}
