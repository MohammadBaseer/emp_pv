// Database queries for runs. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, approvals, jobDescriptionVersions: versions, projects, runJobs, taskComments, taskRuns, tasks, usageRecords, memories, knowledgeDocuments, feedbackItems } = schema;

export const ownTask = (orgId: string, id: string) => and(eq(tasks.id, id), eq(tasks.organizationId, orgId));

export const find = async (tx: Tx, orgId: string, id: string) => (await tx.select().from(tasks).where(ownTask(orgId, id)))[0];

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectActiveRuns(tx: Tx, orgId: string, projectId: string) {
  return tx
    .select({ id: taskRuns.id, taskId: taskRuns.taskId, employeeId: taskRuns.employeeId, startedAt: taskRuns.startedAt })
    .from(taskRuns)
    .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
    .where(and(eq(taskRuns.organizationId, orgId), eq(tasks.projectId, projectId), eq(taskRuns.status, "running")));
}

export function selectRuns(tx: Tx, orgId: string, taskId: string) {
  return tx.select().from(taskRuns).where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.taskId, taskId))).orderBy(asc(taskRuns.startedAt));
}

export function lockRun(tx: Tx, own: SQL | undefined) {
  return tx.select().from(taskRuns).where(own).for("update");
}

export function markRunCancelled(tx: Tx, own: SQL | undefined) {
  return tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() }).where(own).returning();
}

export function deleteRunJob(tx: Tx, orgId: string, runId: string) {
  return tx.delete(runJobs).where(and(eq(runJobs.runId, runId), eq(runJobs.organizationId, orgId)));
}

export function returnTaskToTodo(tx: Tx, orgId: string, taskId: string) {
  return tx.update(tasks).set({ status: "todo" }).where(and(ownTask(orgId, taskId), eq(tasks.status, "in_progress")));
}

export function lockTask(tx: Tx, orgId: string, taskId: string) {
  return tx.select().from(tasks).where(ownTask(orgId, taskId)).for("update");
}

export function insertComment(tx: Tx, orgId: string, taskId: string, userId: string, bodyMd: string) {
  return tx.insert(taskComments).values({ organizationId: orgId, taskId, authorUserId: userId, bodyMd: bodyMd });
}

export function saveReview(tx: Tx, orgId: string, taskId: string, accepted: boolean) {
  return tx.update(tasks).set({ status: accepted ? "done" : "todo", completedAt: accepted ? new Date() : null })
    .where(ownTask(orgId, taskId)).returning();
}

export function lockOrganizationStarts(tx: Tx, orgId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
}

export function findProjectForRun(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ model: projects.llmModel, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt, brief: projects.briefMd }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function findLatestRun(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ id: taskRuns.id }).from(taskRuns)
    .where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.organizationId, orgId))).orderBy(desc(taskRuns.startedAt)).limit(1);
}

export function selectRequestStatuses(tx: Tx, orgId: string, runId: string) {
  return tx.select({ status: approvals.status }).from(approvals).where(and(eq(approvals.runId, runId), eq(approvals.organizationId, orgId)));
}

export function findAssignee(tx: Tx, orgId: string, employeeId: string) {
  return tx.select().from(aiEmployees).where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId)));
}

export function findApprovedJob(tx: Tx, orgId: string, jobDescriptionId: string) {
  return tx.select().from(versions).where(and(eq(versions.jobDescriptionId, jobDescriptionId), eq(versions.organizationId, orgId), eq(versions.status, "approved")));
}

export function findRunningRun(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ id: taskRuns.id }).from(taskRuns).where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.organizationId, orgId), eq(taskRuns.status, "running")));
}

export function findPendingApproval(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.taskId, taskId), eq(approvals.organizationId, orgId), eq(approvals.status, "pending")));
}

export function findEmployeeRunningRun(tx: Tx, orgId: string, employeeId: string) {
  return tx.select({ id: taskRuns.id }).from(taskRuns)
    .where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.employeeId, employeeId), eq(taskRuns.status, "running")));
}

export function findPreviousAnswer(tx: Tx, orgId: string, taskId: string) {
  return tx.select().from(taskRuns)
    .where(and(eq(taskRuns.taskId, taskId), eq(taskRuns.organizationId, orgId), eq(taskRuns.status, "succeeded"))).orderBy(desc(taskRuns.startedAt)).limit(1);
}

export function selectComments(tx: Tx, orgId: string, taskId: string) {
  return tx.select().from(taskComments).where(and(eq(taskComments.taskId, taskId), eq(taskComments.organizationId, orgId))).orderBy(asc(taskComments.createdAt));
}

export function selectSubtaskTitles(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ title: tasks.title }).from(tasks).where(and(eq(tasks.parentTaskId, taskId), eq(tasks.organizationId, orgId))).orderBy(asc(tasks.number));
}

export function selectDecidedRequests(tx: Tx, orgId: string, taskId: string) {
  return tx.select().from(approvals)
    .where(and(eq(approvals.taskId, taskId), eq(approvals.organizationId, orgId))).orderBy(asc(approvals.createdAt));
}

/** The employee's own notes, and the notes of the whole project (team notes), pinned first and newest first. */
export function selectNotes(tx: Tx, orgId: string, employeeId: string, projectId: string) {
  return tx.select({ id: memories.id, content: memories.content, pinned: memories.pinned }).from(memories)
    .where(and(eq(memories.organizationId, orgId), or(eq(memories.employeeId, employeeId), and(isNull(memories.employeeId), eq(memories.projectId, projectId)))))
    .orderBy(desc(memories.pinned), desc(memories.createdAt));
}

export function selectDocuments(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: knowledgeDocuments.id, title: knowledgeDocuments.title, content: knowledgeDocuments.content }).from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.projectId, projectId), eq(knowledgeDocuments.organizationId, orgId)))
    .orderBy(asc(knowledgeDocuments.createdAt));
}

export function findFeedbackSource(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ id: feedbackItems.id }).from(feedbackItems)
    .where(and(eq(feedbackItems.taskId, taskId), eq(feedbackItems.organizationId, orgId))).limit(1);
}

export function insertRun(tx: Tx, orgId: string, taskId: string, employeeId: string, model: string, input: (typeof taskRuns.$inferInsert)["input"], userId: string | null) {
  return tx.insert(taskRuns)
    .values({ organizationId: orgId, taskId, employeeId: employeeId, model: model, input, startedBy: userId })
    .returning();
}

export function insertRunJob(tx: Tx, orgId: string, runId: string) {
  return tx.insert(runJobs).values({ runId: runId, organizationId: orgId });
}

export function insertUsageRecord(tx: Tx, orgId: string, projectId: string, employeeId: string, runId: string) {
  return tx.insert(usageRecords).values({ runId: runId, organizationId: orgId, projectId: projectId, employeeId: employeeId });
}

export function markTaskInProgress(tx: Tx, orgId: string, taskId: string) {
  return tx.update(tasks).set({ status: "in_progress", completedAt: null }).where(ownTask(orgId, taskId));
}
