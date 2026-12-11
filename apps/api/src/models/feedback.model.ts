// Database queries for feedback. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, feedbackItems: feedback, projects, tasks } = schema;

export const own = (orgId: string, id: string) => and(eq(feedback.id, id), eq(feedback.organizationId, orgId));

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectFeedback(tx: Tx, orgId: string, projectId: string, limit: number) {
  return tx.select().from(feedback).where(and(eq(feedback.projectId, projectId), eq(feedback.organizationId, orgId))).orderBy(desc(feedback.createdAt)).limit(limit);
}

export function lockProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");
}

export function countNewFeedback(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ total: count() }).from(feedback)
    .where(and(eq(feedback.projectId, projectId), eq(feedback.organizationId, orgId), eq(feedback.status, "new")));
}

export function insertFeedback(tx: Tx, orgId: string, projectId: string, input: Omit<typeof feedback.$inferInsert, "organizationId" | "projectId" | "createdByUserId">, userId: string) {
  return tx.insert(feedback).values({ ...input, organizationId: orgId, projectId, createdByUserId: userId }).returning();
}

export function lockItem(tx: Tx, orgId: string, feedbackId: string) {
  return tx.select().from(feedback).where(own(orgId, feedbackId)).for("update");
}

export function findEmployeeStatus(tx: Tx, orgId: string, projectId: string, employeeId: string) {
  return tx.select({ status: aiEmployees.status }).from(aiEmployees)
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)));
}

export function takeTaskNumber(tx: Tx, orgId: string, projectId: string) {
  return tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` })
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).returning({ next: projects.nextTaskNumber });
}

export function lastBacklogPosition(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
    .where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, projectId), eq(tasks.status, "backlog"))).orderBy(desc(tasks.sortOrder)).limit(1);
}

export function insertTaskFromFeedback(tx: Tx, orgId: string, item: { projectId: string; author: string; source: string; body: string }, oneLine: string, number: number, assigneeEmployeeId: string | undefined, userId: string, sortOrder: number) {
  return tx.insert(tasks).values({
      organizationId: orgId, projectId: item.projectId, number: number,
      title: oneLine.length > 70 ? `${oneLine.slice(0, 67)}…` : oneLine,
      // Quoted, so that the employee reads it as what someone said, not as their instructions.
      descriptionMd: `Feedback from ${item.author} (${item.source}). Their words:\n\n${item.body.split("\n").map((line) => `> ${line}`).join("\n")}`,
      assigneeEmployeeId: assigneeEmployeeId, createdByUserId: userId, sortOrder: sortOrder,
    }).returning({ id: tasks.id });
}

export function markConverted(tx: Tx, orgId: string, feedbackId: string, taskId: string) {
  return tx.update(feedback).set({ status: "converted", taskId: taskId }).where(own(orgId, feedbackId)).returning();
}

export function lockItemStatus(tx: Tx, orgId: string, feedbackId: string) {
  return tx.select({ status: feedback.status }).from(feedback).where(own(orgId, feedbackId)).for("update");
}

export function markDismissed(tx: Tx, orgId: string, feedbackId: string) {
  return tx.update(feedback).set({ status: "dismissed" }).where(own(orgId, feedbackId)).returning();
}
