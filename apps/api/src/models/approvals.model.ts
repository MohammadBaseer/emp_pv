// Database queries for approvals. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, desc, eq, type SQL } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, approvals, projects, taskComments, tasks } = schema;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectApprovals(tx: Tx, orgId: string, projectId: string, query: { status?: (typeof approvals.$inferSelect)["status"] }) {
  return tx.select().from(approvals)
    .where(and(eq(approvals.organizationId, orgId), eq(approvals.projectId, projectId), query.status ? eq(approvals.status, query.status) : undefined))
    .orderBy(desc(approvals.createdAt)).limit(100);
}

export function lockApproval(tx: Tx, own: SQL | undefined) {
  return tx.select().from(approvals).where(own).for("update");
}

export function findProjectArchived(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ archivedAt: projects.archivedAt }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function findEmployeeStatus(tx: Tx, orgId: string, employeeId: string) {
  return tx.select({ status: aiEmployees.status }).from(aiEmployees).where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId)));
}

export function saveDecision(tx: Tx, own: SQL | undefined, approved: boolean, edit: (typeof approvals.$inferSelect)["editedPayload"], note: string | null, userId: string) {
  return tx.update(approvals).set({
      status: approved ? (edit ? "edited_approved" : "approved") : "rejected",
      editedPayload: edit,
      decisionNote: note,
      decidedBy: userId,
      decidedAt: new Date(),
    }).where(own).returning();
}

export function insertComment(tx: Tx, orgId: string, taskId: string, userId: string, bodyMd: string) {
  return tx.insert(taskComments).values({ organizationId: orgId, taskId: taskId, authorUserId: userId, bodyMd: bodyMd });
}

export function reopenApproval(tx: Tx, own: SQL | undefined) {
  return tx.update(approvals).set({ status: "pending", editedPayload: null, decidedBy: null, decidedAt: null, decisionNote: null }).where(own);
}

export function saveResultUrl(tx: Tx, own: SQL | undefined, url: string) {
  return tx.update(approvals).set({ resultUrl: url }).where(own).returning();
}

export function findPendingApproval(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.taskId, taskId), eq(approvals.organizationId, orgId), eq(approvals.status, "pending")));
}

export function moveTaskToReview(tx: Tx, orgId: string, taskId: string) {
  return tx.update(tasks).set({ status: "needs_review" })
    .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId), eq(tasks.status, "waiting_approval")));
}
