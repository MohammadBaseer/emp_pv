// Database queries for reports. Each runs inside the caller's tenant transaction, and filters by organization as well.
import { schema } from "@uswah/db";
import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, lt, ne, notInArray, sql, sum } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { reports, projects, tasks, taskRuns, usageRecords, approvals, aiEmployees, calendarEvents } = schema;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id, key: projects.key, archivedAt: projects.archivedAt }).from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

/** The projects that may need a report, in any organization (the worker may read projects, nothing else of them). One page at a time, after `afterId`. */
export function selectLiveProjects(tx: Tx, afterId: string | undefined, limit: number) {
  return tx.select({ id: projects.id, organizationId: projects.organizationId }).from(projects)
    .where(and(sql`${projects.archivedAt} is null`, afterId ? gt(projects.id, afterId) : undefined)).orderBy(asc(projects.id)).limit(limit);
}

/** One cheap look: did anything happen in the period? (An idle project is not counted in full again and again.) */
export async function hadAnything(tx: Tx, orgId: string, projectId: string, from: Date, to: Date) {
  const [row] = await tx.select({ active: sql<boolean>`(
    exists (select 1 from tasks where organization_id = ${orgId} and project_id = ${projectId} and ((created_at >= ${from} and created_at < ${to}) or (completed_at >= ${from} and completed_at < ${to})))
    or exists (select 1 from task_runs r join tasks t on t.id = r.task_id and t.organization_id = ${orgId} where r.organization_id = ${orgId} and t.project_id = ${projectId} and r.started_at >= ${from} and r.started_at < ${to})
    or exists (select 1 from approvals where organization_id = ${orgId} and project_id = ${projectId} and ((created_at >= ${from} and created_at < ${to}) or (decided_at >= ${from} and decided_at < ${to})))
  )` }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
  return row?.active === true;
}

export function listReports(tx: Tx, orgId: string, projectId: string, kind: string | undefined, limit: number) {
  return tx.select({ id: reports.id, kind: reports.kind, periodStart: reports.periodStart, periodEnd: reports.periodEnd, final: reports.final, createdAt: reports.createdAt, automatic: sql<boolean>`${reports.createdByUserId} is null`, data: reports.data })
    .from(reports).where(and(eq(reports.projectId, projectId), eq(reports.organizationId, orgId), kind ? eq(reports.kind, kind) : undefined))
    .orderBy(desc(reports.periodStart), desc(reports.createdAt)).limit(limit);
}

export function findReport(tx: Tx, orgId: string, reportId: string) {
  return tx.select({ id: reports.id, projectId: reports.projectId, kind: reports.kind, periodStart: reports.periodStart, periodEnd: reports.periodEnd, final: reports.final, createdAt: reports.createdAt, automatic: sql<boolean>`${reports.createdByUserId} is null`, data: reports.data })
    .from(reports).where(and(eq(reports.id, reportId), eq(reports.organizationId, orgId)));
}

export function findFinalReport(tx: Tx, orgId: string, projectId: string, kind: string, periodStart: string) {
  return tx.select({ id: reports.id }).from(reports)
    .where(and(eq(reports.projectId, projectId), eq(reports.organizationId, orgId), eq(reports.kind, kind), eq(reports.periodStart, periodStart), eq(reports.final, true)));
}

/** One report for a period: made again, it replaces the one before (a report asked for in the middle of a period is made final later). */
export function saveReport(tx: Tx, orgId: string, input: { projectId: string; kind: string; periodStart: string; periodEnd: string; final: boolean; data: Record<string, unknown>; userId: string | null }) {
  const { userId, ...rest } = input;
  return tx.insert(reports).values({ ...rest, organizationId: orgId, createdByUserId: userId })
    .onConflictDoUpdate({ target: [reports.projectId, reports.kind, reports.periodStart], set: { periodEnd: rest.periodEnd, final: rest.final, data: rest.data, createdByUserId: userId, createdAt: sql`now()` }, setWhere: eq(reports.organizationId, orgId) })
    .returning({ id: reports.id });
}

// ---- What is counted. `from` is included, `to` is not. ----

export async function countTasks(tx: Tx, orgId: string, projectId: string, from: Date, to: Date) {
  const [made] = await tx.select({ n: count() }).from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.organizationId, orgId), gte(tasks.createdAt, from), lt(tasks.createdAt, to)));
  const [finished] = await tx.select({ n: count() }).from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.organizationId, orgId), gte(tasks.completedAt, from), lt(tasks.completedAt, to)));
  const byStatus = await tx.select({ status: tasks.status, n: count() }).from(tasks).where(and(eq(tasks.projectId, projectId), eq(tasks.organizationId, orgId))).groupBy(tasks.status);
  return { created: made.n, completed: finished.n, byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n])) as Record<string, number> };
}

const taskColumns = { id: tasks.id, number: tasks.number, title: tasks.title, assigneeEmployeeId: tasks.assigneeEmployeeId, dueAt: tasks.dueAt, status: tasks.status };

export function completedTasks(tx: Tx, orgId: string, projectId: string, from: Date, to: Date, limit: number) {
  return tx.select(taskColumns).from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.organizationId, orgId), gte(tasks.completedAt, from), lt(tasks.completedAt, to))).orderBy(asc(tasks.completedAt)).limit(limit);
}

/** Not done and past its due time at the end of the period. */
export function overdueTasks(tx: Tx, orgId: string, projectId: string, to: Date, limit: number) {
  return tx.select(taskColumns).from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.organizationId, orgId), isNotNull(tasks.dueAt), lt(tasks.dueAt, to), ne(tasks.status, "done")))
    .orderBy(asc(tasks.dueAt)).limit(limit);
}

export function dueSoonTasks(tx: Tx, orgId: string, projectId: string, from: Date, to: Date, limit: number) {
  return tx.select(taskColumns).from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.organizationId, orgId), gte(tasks.dueAt, from), lt(tasks.dueAt, to), ne(tasks.status, "done")))
    .orderBy(asc(tasks.dueAt)).limit(limit);
}

/** Runs that started in the period, for the tasks of this project, by employee and result. */
export function runsByEmployee(tx: Tx, orgId: string, projectId: string, from: Date, to: Date) {
  return tx.select({ employeeId: taskRuns.employeeId, status: taskRuns.status, n: count() }).from(taskRuns)
    .innerJoin(tasks, and(eq(tasks.id, taskRuns.taskId), eq(tasks.organizationId, orgId)))
    .where(and(eq(taskRuns.organizationId, orgId), eq(tasks.projectId, projectId), gte(taskRuns.startedAt, from), lt(taskRuns.startedAt, to)))
    .groupBy(taskRuns.employeeId, taskRuns.status);
}

export function failedRuns(tx: Tx, orgId: string, projectId: string, from: Date, to: Date, limit: number) {
  return tx.select({ taskId: tasks.id, number: tasks.number, title: tasks.title, employeeId: taskRuns.employeeId }).from(taskRuns)
    .innerJoin(tasks, and(eq(tasks.id, taskRuns.taskId), eq(tasks.organizationId, orgId)))
    .where(and(eq(taskRuns.organizationId, orgId), eq(tasks.projectId, projectId), eq(taskRuns.status, "failed"), gte(taskRuns.startedAt, from), lt(taskRuns.startedAt, to)))
    .orderBy(desc(taskRuns.startedAt)).limit(limit);
}

export function costByEmployee(tx: Tx, orgId: string, projectId: string, from: Date, to: Date) {
  return tx.select({ employeeId: usageRecords.employeeId, micro: sum(usageRecords.costMicroUsd).mapWith(Number) }).from(usageRecords)
    .where(and(eq(usageRecords.projectId, projectId), eq(usageRecords.organizationId, orgId), gte(usageRecords.createdAt, from), lt(usageRecords.createdAt, to)))
    .groupBy(usageRecords.employeeId);
}

export function approvalsMade(tx: Tx, orgId: string, projectId: string, from: Date, to: Date) {
  return tx.select({ status: approvals.status, n: count() }).from(approvals)
    .where(and(eq(approvals.projectId, projectId), eq(approvals.organizationId, orgId), gte(approvals.createdAt, from), lt(approvals.createdAt, to))).groupBy(approvals.status);
}

/** Decided in the period (whenever they were asked). */
export function approvalsDecided(tx: Tx, orgId: string, projectId: string, from: Date, to: Date) {
  return tx.select({ status: approvals.status, n: count() }).from(approvals)
    .where(and(eq(approvals.projectId, projectId), eq(approvals.organizationId, orgId), inArray(approvals.status, ["approved", "edited_approved", "rejected"]), gte(approvals.decidedAt, from), lt(approvals.decidedAt, to))).groupBy(approvals.status);
}

export function pendingApprovals(tx: Tx, orgId: string, projectId: string, limit: number) {
  return tx.select({ summary: approvals.summary, employeeId: approvals.employeeId, createdAt: approvals.createdAt }).from(approvals)
    .where(and(eq(approvals.projectId, projectId), eq(approvals.organizationId, orgId), eq(approvals.status, "pending"))).orderBy(asc(approvals.createdAt)).limit(limit);
}

export function activeEmployees(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: aiEmployees.id, name: aiEmployees.name, title: aiEmployees.title }).from(aiEmployees)
    .where(and(eq(aiEmployees.projectId, projectId), eq(aiEmployees.organizationId, orgId), notInArray(aiEmployees.status, ["fired", "draft"]))).orderBy(asc(aiEmployees.name)).limit(100);
}

/** Every employee named in the report, also the ones who left since. */
export function employeeNames(tx: Tx, orgId: string, ids: string[]) {
  return ids.length ? tx.select({ id: aiEmployees.id, name: aiEmployees.name, title: aiEmployees.title }).from(aiEmployees).where(and(eq(aiEmployees.organizationId, orgId), inArray(aiEmployees.id, ids))) : Promise.resolve([]);
}

export function upcomingEvents(tx: Tx, orgId: string, projectId: string, fromDay: string, toDay: string, limit: number) {
  return tx.select({ title: calendarEvents.title, day: calendarEvents.day, startsAt: calendarEvents.startsAt, kind: calendarEvents.kind }).from(calendarEvents)
    .where(and(eq(calendarEvents.projectId, projectId), eq(calendarEvents.organizationId, orgId), gte(calendarEvents.day, fromDay), lt(calendarEvents.day, toDay)))
    .orderBy(asc(calendarEvents.day), asc(calendarEvents.startsAt)).limit(limit);
}
