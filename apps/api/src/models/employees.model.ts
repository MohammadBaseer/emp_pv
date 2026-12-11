// Database queries for employees. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, jobDescriptions, projects, runJobs, taskRuns, tasks } = schema;

export type Status = (typeof aiEmployees.$inferSelect)["status"];

export const find = async (tx: Tx, orgId: string, id: string) =>
  (await tx.select().from(aiEmployees).where(and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId))))[0];

export const hasProject = async (tx: Tx, orgId: string, id: string) =>
  (await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))).length > 0;

export const hasJobDescription = async (tx: Tx, orgId: string, projectId: string, id: string) =>
  (await tx.select({ id: jobDescriptions.id }).from(jobDescriptions)
    .where(and(eq(jobDescriptions.id, id), eq(jobDescriptions.organizationId, orgId), eq(jobDescriptions.projectId, projectId)))).length > 0;

export function selectEmployees(tx: Tx, orgId: string, projectId: string, query: { status?: Status; kind?: (typeof aiEmployees.$inferSelect)["kind"] }) {
  return tx
    .select()
    .from(aiEmployees)
    .where(and(
      eq(aiEmployees.organizationId, orgId),
      eq(aiEmployees.projectId, projectId),
      query.status ? eq(aiEmployees.status, query.status) : undefined,
      query.kind ? eq(aiEmployees.kind, query.kind) : undefined,
    ))
    .orderBy(asc(aiEmployees.createdAt), asc(aiEmployees.name));
}

export function insertEmployee(tx: Tx, orgId: string, projectId: string, input: Omit<typeof aiEmployees.$inferInsert, "organizationId" | "projectId">) {
  return tx.insert(aiEmployees).values({ ...input, organizationId: orgId, projectId }).returning();
}

export function updateEmployeeById(tx: Tx, orgId: string, id: string, input: Partial<typeof aiEmployees.$inferInsert>) {
  return tx.update(aiEmployees).set(input).where(and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId))).returning();
}

export function moveStatus(tx: Tx, orgId: string, id: string, values: Partial<typeof aiEmployees.$inferInsert>, from: Status[]) {
  return tx.update(aiEmployees).set(values).where(and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId), inArray(aiEmployees.status, from))).returning();
}

export function clearManager(tx: Tx, orgId: string, id: string) {
  return tx.update(aiEmployees).set({ managerId: null }).where(and(eq(aiEmployees.managerId, id), eq(aiEmployees.organizationId, orgId)));
}

export function fireSubagents(tx: Tx, orgId: string, id: string) {
  return tx.update(aiEmployees).set({ status: "fired", firedAt: new Date(), pausedAt: null }).where(and(eq(aiEmployees.parentId, id), eq(aiEmployees.organizationId, orgId)));
}

export function selectLeaving(tx: Tx, orgId: string, id: string) {
  return tx.select({ id: aiEmployees.id }).from(aiEmployees).where(and(eq(aiEmployees.organizationId, orgId), or(eq(aiEmployees.id, id), eq(aiEmployees.parentId, id))));
}

export function cancelRunsOf(tx: Tx, orgId: string, gone: ReturnType<typeof selectLeaving>) {
  return tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() })
    .where(and(eq(taskRuns.organizationId, orgId), inArray(taskRuns.employeeId, gone), eq(taskRuns.status, "running"))).returning({ id: taskRuns.id, taskId: taskRuns.taskId });
}

export function deleteRunJobs(tx: Tx, orgId: string, runIds: string[]) {
  return tx.delete(runJobs).where(and(inArray(runJobs.runId, runIds), eq(runJobs.organizationId, orgId)));
}

export function reassignOpenTasks(tx: Tx, orgId: string, gone: ReturnType<typeof selectLeaving>, heirId: string | null) {
  return tx.update(tasks).set({ assigneeEmployeeId: heirId }).where(and(eq(tasks.organizationId, orgId), inArray(tasks.assigneeEmployeeId, gone), ne(tasks.status, "done")));
}

export function returnTasksToTodo(tx: Tx, orgId: string, taskIds: string[]) {
  return tx.update(tasks).set({ status: "todo" }).where(and(inArray(tasks.id, taskIds), eq(tasks.organizationId, orgId), eq(tasks.status, "in_progress")));
}
