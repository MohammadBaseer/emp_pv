// Database queries for activity. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { type AnyPgColumn } from "drizzle-orm/pg-core";
import { type Tx } from "../tools/types.js";

const { aiEmployees, approvals, projects, taskComments, taskRuns, tasks, users } = schema;

/** Where one page of the feed starts, and its order. */
export type Page = { older: SQL | undefined; order: [SQL, SQL] };
type TaskFields = { taskId: typeof tasks.id; taskNumber: typeof tasks.number; taskTitle: typeof tasks.title };
type OnTask = (taskId: AnyPgColumn) => SQL | undefined;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectRunEntries(tx: Tx, orgId: string, at: typeof taskRuns.startedAt | typeof taskRuns.finishedAt, finished: boolean, employeeId: string | undefined, p: Page, limit: number, task: TaskFields, onTask: OnTask) {
  return tx.select({ id: taskRuns.id, at, status: taskRuns.status, error: taskRuns.error, employeeId: taskRuns.employeeId, actor: users.name, ...task })
    .from(taskRuns).innerJoin(tasks, onTask(taskRuns.taskId)).leftJoin(users, eq(users.id, taskRuns.startedBy))
    .where(and(eq(taskRuns.organizationId, orgId), finished ? and(isNotNull(taskRuns.finishedAt), ne(taskRuns.status, "running")) : undefined,
      employeeId ? eq(taskRuns.employeeId, employeeId) : undefined, p.older))
    .orderBy(...p.order).limit(limit);
}

export function selectApprovalEntries(tx: Tx, orgId: string, projectId: string, at: typeof approvals.createdAt | typeof approvals.decidedAt, decided: boolean, employeeId: string | undefined, p: Page, limit: number, task: TaskFields, onTask: OnTask) {
  return tx.select({ id: approvals.id, at, status: approvals.status, summary: approvals.summary, url: approvals.resultUrl, payload: approvals.payload, employeeId: approvals.employeeId, actor: users.name, ...task })
    .from(approvals).innerJoin(tasks, onTask(approvals.taskId)).leftJoin(users, eq(users.id, approvals.decidedBy))
    .where(and(eq(approvals.organizationId, orgId), eq(approvals.projectId, projectId),
      // What was saved without asking was never asked for.
      decided ? undefined : sql`${approvals.payload} ->> 'automatic' is null`,
      decided ? and(isNotNull(approvals.decidedAt), ne(approvals.status, "pending")) : undefined,
      employeeId ? eq(approvals.employeeId, employeeId) : undefined, p.older))
    .orderBy(...p.order).limit(limit);
}

export function selectTaskEntries(tx: Tx, orgId: string, projectId: string, at: typeof tasks.createdAt | typeof tasks.completedAt, employeeId: string | undefined, p: Page, limit: number, task: TaskFields) {
  return tx.select({ id: tasks.id, at, employeeId: tasks.assigneeEmployeeId, actor: users.name, ...task })
    .from(tasks).leftJoin(users, eq(users.id, tasks.createdByUserId))
    .where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, projectId), isNotNull(at),
      employeeId ? eq(tasks.assigneeEmployeeId, employeeId) : undefined, p.older))
    .orderBy(...p.order).limit(limit);
}

export function selectCommentEntries(tx: Tx, orgId: string, employeeId: string | undefined, c: Page, limit: number, task: TaskFields, onTask: OnTask) {
  return tx.select({ id: taskComments.id, at: taskComments.createdAt, text: taskComments.bodyMd, employeeId: tasks.assigneeEmployeeId, actor: users.name, ...task })
    .from(taskComments).innerJoin(tasks, onTask(taskComments.taskId)).leftJoin(users, eq(users.id, taskComments.authorUserId))
    .where(and(eq(taskComments.organizationId, orgId), employeeId ? eq(tasks.assigneeEmployeeId, employeeId) : undefined, c.older))
    .orderBy(...c.order).limit(limit);
}

export function selectEmployeeEntries(tx: Tx, orgId: string, projectId: string, at: typeof aiEmployees.hiredAt | typeof aiEmployees.firedAt, employeeId: string | undefined, p: Page, limit: number) {
  return tx.select({ id: aiEmployees.id, at }).from(aiEmployees)
    .where(and(eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId), isNotNull(at),
      employeeId ? eq(aiEmployees.id, employeeId) : undefined, p.older))
    .orderBy(...p.order).limit(limit);
}
