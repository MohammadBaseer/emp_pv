// Builds a project's activity feed from the records of runs, approvals, tasks, comments and employees.
import { schema, withOrg } from "@uswah/db";
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { findProject, selectRunEntries, selectApprovalEntries, selectTaskEntries, selectCommentEntries, selectEmployeeEntries } from "../models/activity.model.js";
import type { Db } from "../utils/db.js";

const { aiEmployees, approvals, taskComments, taskRuns, tasks } = schema;

export type ActivityType =
  | "run_started" | "run_succeeded" | "run_failed" | "run_cancelled"
  | "approval_requested" | "approval_approved" | "approval_rejected" | "approval_expired" | "approval_automatic"
  | "task_created" | "task_done" | "comment" | "employee_hired" | "employee_fired";

export interface Entry {
  id: string;
  type: ActivityType;
  at: Date;
  employeeId: string | null;
  taskId: string | null;
  taskNumber: number | null;
  taskTitle: string | null;
  /** The person who did it, if a person did. */
  actor: string | null;
  text: string | null;
  url: string | null;
}

export const cut = (text: string | null) => (text && text.length > 200 ? `${text.slice(0, 199)}…` : text);

/** The project's newest entries older than `before`; null when there is no such project. */
export function projectActivity(db: Db, orgId: string, projectId: string, { employeeId, before, limit }: { employeeId?: string; before?: string; limit: number }) {
  // The time has no "_", so the first one separates it from the id.
  const split = before?.indexOf("_") ?? 0;
  const beforeAt = before?.slice(0, split);
  const beforeId = before?.slice(split + 1);

  return withOrg(db, orgId, async (tx) => {
    const [project] = await findProject(tx, orgId, projectId);
    if (!project) return null;

    // Each kind of entry gives its newest `limit` older than the cursor; together they hold the page.
    // Times are compared in milliseconds, as the cursor has them, and the id settles equal times.
    const page = (kind: string, at: AnyPgColumn, id: AnyPgColumn) => {
      const time = sql`date_trunc('milliseconds', ${at})`;
      const key = sql`(${`${kind}:`} || ${id}::text) collate "C"`;
      return {
        older: before ? sql`(${time} < ${beforeAt}::timestamptz or (${time} = ${beforeAt}::timestamptz and ${key} < ${beforeId}))` : undefined,
        order: [sql`${time} desc`, sql`${key} desc`] as [SQL, SQL],
      };
    };
    const entry = (kind: string, rowId: string, values: Pick<Entry, "type" | "at"> & Partial<Entry>): Entry =>
      ({ employeeId: null, taskId: null, taskNumber: null, taskTitle: null, actor: null, url: null, ...values, id: `${kind}:${rowId}`, text: cut(values.text ?? null) });
    const task = { taskId: tasks.id, taskNumber: tasks.number, taskTitle: tasks.title };
    const onTask = (taskId: AnyPgColumn) => and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId), eq(tasks.projectId, project.id));
    const entries: Entry[] = [];

    // Runs: one entry when it starts and one when it ends.
    for (const [kind, at, finished] of [["start", taskRuns.startedAt, false], ["finish", taskRuns.finishedAt, true]] as const) {
      const p = page(kind, at, taskRuns.id);
      const rows = await selectRunEntries(tx, orgId, at, finished, employeeId, p, limit, task, onTask);
      entries.push(...rows.map(({ id, at, status, error, actor, ...row }) => entry(kind, id, {
        ...row, at: at!,
        type: finished ? (`run_${status}` as ActivityType) : "run_started",
        actor: finished ? null : actor,
        text: finished && status === "failed" ? error : null,
      })));
    }

    // Approvals: asked, and decided.
    for (const [kind, at, decided] of [["ask", approvals.createdAt, false], ["decision", approvals.decidedAt, true]] as const) {
      const p = page(kind, at, approvals.id);
      const rows = await selectApprovalEntries(tx, orgId, project.id, at, decided, employeeId, p, limit, task, onTask);
      entries.push(...rows.map(({ id, at, status, summary, url, payload, actor, ...row }) => entry(kind, id, {
        ...row, at: at!,
        type: !decided ? "approval_requested" : payload.automatic ? "approval_automatic" : status === "rejected" ? "approval_rejected" : status === "expired" ? "approval_expired" : "approval_approved",
        actor: decided ? actor : null,
        url: decided ? url : null,
        text: summary,
      })));
    }

    // Tasks: created, and moved to Done.
    for (const [kind, at, type] of [["task", tasks.createdAt, "task_created"], ["done", tasks.completedAt, "task_done"]] as const) {
      const p = page(kind, at, tasks.id);
      const rows = await selectTaskEntries(tx, orgId, project.id, at, employeeId, p, limit, task);
      // Who moved a card to Done is not recorded.
      entries.push(...rows.map(({ id, at, actor, ...row }) => entry(kind, id, { ...row, at: at!, type, actor: type === "task_created" ? actor : null })));
    }

    const c = page("comment", taskComments.createdAt, taskComments.id);
    const comments = await selectCommentEntries(tx, orgId, employeeId, c, limit, task, onTask);
    entries.push(...comments.map(({ id, ...row }) => entry("comment", id, { ...row, type: "comment" })));

    for (const [kind, at, type] of [["hire", aiEmployees.hiredAt, "employee_hired"], ["fire", aiEmployees.firedAt, "employee_fired"]] as const) {
      const p = page(kind, at, aiEmployees.id);
      const rows = await selectEmployeeEntries(tx, orgId, project.id, at, employeeId, p, limit);
      entries.push(...rows.map(({ id, at }) => entry(kind, id, { at: at!, type, employeeId: id })));
    }

    // The same order as in the queries: newest first, then the id.
    const time = (e: Entry) => e.at.getTime();
    return entries.sort((a, b) => time(b) - time(a) || (a.id < b.id ? 1 : -1)).slice(0, limit);
  });
}
