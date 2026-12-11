// A project's activity feed: what its employees and people did. Read from the records that already
// exist, so there is no table of its own: what is deleted leaves the feed, and card moves other than
// to Done are not recorded anywhere.
import { schema, withOrg } from "@uswah/db";
import { and, eq, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { Router } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { aiEmployees, approvals, projects, taskComments, taskRuns, tasks, users } = schema;

/** `before` is the `next` value of the page above. */
const query = z.strictObject({
  employeeId: z.uuid().optional(),
  before: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z_[a-z_]+:[0-9a-f-]{36}$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export type ActivityType =
  | "run_started" | "run_succeeded" | "run_failed" | "run_cancelled"
  | "approval_requested" | "approval_approved" | "approval_rejected" | "approval_expired" | "approval_automatic"
  | "task_created" | "task_done" | "comment" | "employee_hired" | "employee_fired";

interface Entry {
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

const cut = (text: string | null) => (text && text.length > 200 ? `${text.slice(0, 199)}…` : text);

export function activityRoutes(db: Db) {
  const router = Router();

  router.get("/orgs/:orgId/projects/:projectId/activity", requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const projectId = z.uuid().safeParse((req.params as Record<string, string>).projectId);
    const input = parse(res, query, req.query);
    if (!input) return;
    const { employeeId, before, limit } = input;
    // The time has no "_", so the first one separates it from the id.
    const split = before?.indexOf("_") ?? 0;
    const beforeAt = before?.slice(0, split);
    const beforeId = before?.slice(split + 1);

    const data = projectId.success ? await withOrg(db, orgId, async (tx) => {
      const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId.data), eq(projects.organizationId, orgId)));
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
        const rows = await tx.select({ id: taskRuns.id, at, status: taskRuns.status, error: taskRuns.error, employeeId: taskRuns.employeeId, actor: users.name, ...task })
          .from(taskRuns).innerJoin(tasks, onTask(taskRuns.taskId)).leftJoin(users, eq(users.id, taskRuns.startedBy))
          .where(and(eq(taskRuns.organizationId, orgId), finished ? and(isNotNull(taskRuns.finishedAt), ne(taskRuns.status, "running")) : undefined,
            employeeId ? eq(taskRuns.employeeId, employeeId) : undefined, p.older))
          .orderBy(...p.order).limit(limit);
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
        const rows = await tx.select({ id: approvals.id, at, status: approvals.status, summary: approvals.summary, url: approvals.resultUrl, payload: approvals.payload, employeeId: approvals.employeeId, actor: users.name, ...task })
          .from(approvals).innerJoin(tasks, onTask(approvals.taskId)).leftJoin(users, eq(users.id, approvals.decidedBy))
          .where(and(eq(approvals.organizationId, orgId), eq(approvals.projectId, project.id),
            // What was saved without asking was never asked for.
            decided ? undefined : sql`${approvals.payload} ->> 'automatic' is null`,
            decided ? and(isNotNull(approvals.decidedAt), ne(approvals.status, "pending")) : undefined,
            employeeId ? eq(approvals.employeeId, employeeId) : undefined, p.older))
          .orderBy(...p.order).limit(limit);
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
        const rows = await tx.select({ id: tasks.id, at, employeeId: tasks.assigneeEmployeeId, actor: users.name, ...task })
          .from(tasks).leftJoin(users, eq(users.id, tasks.createdByUserId))
          .where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, project.id), isNotNull(at),
            employeeId ? eq(tasks.assigneeEmployeeId, employeeId) : undefined, p.older))
          .orderBy(...p.order).limit(limit);
        // Who moved a card to Done is not recorded.
        entries.push(...rows.map(({ id, at, actor, ...row }) => entry(kind, id, { ...row, at: at!, type, actor: type === "task_created" ? actor : null })));
      }

      const c = page("comment", taskComments.createdAt, taskComments.id);
      const comments = await tx.select({ id: taskComments.id, at: taskComments.createdAt, text: taskComments.bodyMd, employeeId: tasks.assigneeEmployeeId, actor: users.name, ...task })
        .from(taskComments).innerJoin(tasks, onTask(taskComments.taskId)).leftJoin(users, eq(users.id, taskComments.authorUserId))
        .where(and(eq(taskComments.organizationId, orgId), employeeId ? eq(tasks.assigneeEmployeeId, employeeId) : undefined, c.older))
        .orderBy(...c.order).limit(limit);
      entries.push(...comments.map(({ id, ...row }) => entry("comment", id, { ...row, type: "comment" })));

      for (const [kind, at, type] of [["hire", aiEmployees.hiredAt, "employee_hired"], ["fire", aiEmployees.firedAt, "employee_fired"]] as const) {
        const p = page(kind, at, aiEmployees.id);
        const rows = await tx.select({ id: aiEmployees.id, at }).from(aiEmployees)
          .where(and(eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, project.id), isNotNull(at),
            employeeId ? eq(aiEmployees.id, employeeId) : undefined, p.older))
          .orderBy(...p.order).limit(limit);
        entries.push(...rows.map(({ id, at }) => entry(kind, id, { at: at!, type, employeeId: id })));
      }

      // The same order as in the queries: newest first, then the id.
      const time = (e: Entry) => e.at.getTime();
      return entries.sort((a, b) => time(b) - time(a) || (a.id < b.id ? 1 : -1)).slice(0, limit);
    }) : null;

    if (!data) return sendError(res, 404, "not_found", "Project not found");
    const last = data.length === limit ? data[data.length - 1] : undefined;
    res.json({ data, next: last ? `${last.at.toISOString()}_${last.id}` : null });
  });

  return router;
}
