// Recurring tasks (workflow WF-2): a rule makes a task on a schedule (daily, weekly or monthly, at a local time in a
// time zone) and may start the assigned employee on it. The worker checks for due rules about once a minute.
import { schema, withOrg, withWorker } from "@uswah/db";
import { and, asc, desc, eq, lte, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { add } from "./services/inbox.service.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import type { createRunStarter } from "./runs.js";

const { aiEmployees, projects, recurringTasks, tasks } = schema;

/** How many rules a project may have. */
const MAX_RULES = 50;

const isZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

export interface Schedule {
  frequency: string;
  hour: number;
  minute: number;
  /** 0 = Monday … 6 = Sunday; weekly only. */
  weekday: number | null;
  /** 1 to 28; monthly only. */
  dayOfMonth: number | null;
  timezone: string;
}

/** The zone's offset from UTC at an instant, in milliseconds. */
function offsetAt(zone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant at which a wall clock in `zone` shows this date and time. A time that does not exist (clocks jump forward) moves forward. */
function instantOf(zone: string, year: number, month: number, day: number, hour: number, minute: number): Date {
  const wall = Date.UTC(year, month, day, hour, minute);
  let guess = wall - offsetAt(zone, new Date(wall));
  guess = wall - offsetAt(zone, new Date(guess));
  return new Date(guess);
}

/** The first time after `after` at which the schedule fires. */
export function nextRun(schedule: Schedule, after: Date): Date {
  const local = new Date(after.getTime() + offsetAt(schedule.timezone, after));
  // Start from yesterday's local date: a firing a few hours ago in another zone's day can still be later than `after`.
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - 1);
  for (let i = 0; i < 800; i++) {
    const day = new Date(start + i * 86_400_000);
    const weekday = (day.getUTCDay() + 6) % 7;
    if (schedule.frequency === "weekly" && weekday !== schedule.weekday) continue;
    if (schedule.frequency === "monthly" && day.getUTCDate() !== schedule.dayOfMonth) continue;
    const at = instantOf(schedule.timezone, day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), schedule.hour, schedule.minute);
    if (at.getTime() > after.getTime()) return at;
  }
  throw new Error("No next run found");
}

const rule = z.strictObject({
  title: z.string().trim().min(1).max(200),
  descriptionMd: z.string().max(50_000).default(""),
  priority: z.enum(schema.taskPriority.enumValues).default("medium"),
  assigneeEmployeeId: z.uuid().nullable().default(null),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  weekday: z.number().int().min(0).max(6).nullable().default(null),
  dayOfMonth: z.number().int().min(1).max(28).nullable().default(null),
  timezone: z.string().refine(isZone, "Unknown time zone").default("UTC"),
  autoRun: z.boolean().default(false),
  enabled: z.boolean().default(true),
}).superRefine((value, ctx) => {
  if (value.frequency === "weekly" && value.weekday === null) ctx.addIssue({ code: "custom", path: ["weekday"], message: "Choose the day of the week" });
  if (value.frequency === "monthly" && value.dayOfMonth === null) ctx.addIssue({ code: "custom", path: ["dayOfMonth"], message: "Choose the day of the month (1 to 28)" });
  if (value.autoRun && !value.assigneeEmployeeId) ctx.addIssue({ code: "custom", path: ["autoRun"], message: "Choose an employee to start work automatically" });
});
const changes = z.strictObject({
  title: z.string().trim().min(1).max(200),
  descriptionMd: z.string().max(50_000),
  priority: z.enum(schema.taskPriority.enumValues),
  assigneeEmployeeId: z.uuid().nullable(),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59),
  weekday: z.number().int().min(0).max(6).nullable(),
  dayOfMonth: z.number().int().min(1).max(28).nullable(),
  timezone: z.string().refine(isZone, "Unknown time zone"),
  autoRun: z.boolean(),
  enabled: z.boolean(),
}).partial().refine((c) => Object.keys(c).length > 0, { message: "Nothing to change" });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
type Rule = typeof recurringTasks.$inferSelect;
const shown = (r: Rule) => ({
  id: r.id, projectId: r.projectId, title: r.title, descriptionMd: r.descriptionMd, priority: r.priority, assigneeEmployeeId: r.assigneeEmployeeId,
  frequency: r.frequency, hour: r.hour, minute: r.minute, weekday: r.weekday, dayOfMonth: r.dayOfMonth, timezone: r.timezone,
  autoRun: r.autoRun, enabled: r.enabled, nextRunAt: r.nextRunAt, lastRunAt: r.lastRunAt, createdAt: r.createdAt,
});

export function recurringRoutes(db: Db) {
  const router = Router();
  type Tx = Parameters<Parameters<typeof withOrg>[2]>[0];

  async function employeeProblem(tx: Tx, orgId: string, projectId: string, employeeId: string | null) {
    if (!employeeId) return null;
    const [employee] = await tx.select({ status: aiEmployees.status }).from(aiEmployees)
      .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)));
    return !employee || employee.status === "fired" ? "Assignee must be a current employee in this project" : null;
  }

  router.get("/orgs/:orgId/projects/:projectId/recurring-tasks", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!isId(projectId)) return sendError(res, 404, "not_found", "Project not found");
    const data = await withOrg(db, orgId, async (tx) => {
      const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
      if (!project) return null;
      return tx.select().from(recurringTasks).where(and(eq(recurringTasks.organizationId, orgId), eq(recurringTasks.projectId, projectId))).orderBy(asc(recurringTasks.createdAt));
    });
    if (!data) return sendError(res, 404, "not_found", "Project not found");
    res.json({ data: data.map(shown) });
  });

  router.post("/orgs/:orgId/projects/:projectId/recurring-tasks", requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, rule, req.body);
    if (!input) return;
    if (!isId(projectId)) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      const [project] = await tx.select({ archivedAt: projects.archivedAt }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
      if (!project) return () => sendError(res, 404, "not_found", "Project not found");
      if (project.archivedAt) return () => sendError(res, 409, "conflict", "This project is archived");
      const problem = await employeeProblem(tx, orgId, projectId, input.assigneeEmployeeId);
      if (problem) return () => sendError(res, 400, "validation_failed", problem);
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(recurringTasks).where(and(eq(recurringTasks.organizationId, orgId), eq(recurringTasks.projectId, projectId)));
      if (n >= MAX_RULES) return () => sendError(res, 409, "conflict", `A project can have at most ${MAX_RULES} recurring tasks`);
      const [created] = await tx.insert(recurringTasks).values({
        ...input, organizationId: orgId, projectId, createdByUserId: res.locals.user.id, nextRunAt: nextRun(input, new Date()),
      }).returning();
      return () => res.status(201).json(shown(created));
    }).then((respond) => respond());
  });

  router.patch("/orgs/:orgId/recurring-tasks/:ruleId", requireRole(db, "member"), async (req, res) => {
    const { orgId, ruleId } = req.params as { orgId: string; ruleId: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    if (!isId(ruleId)) return sendError(res, 404, "not_found", "Recurring task not found");
    await withOrg(db, orgId, async (tx) => {
      const [current] = await tx.select().from(recurringTasks).where(and(eq(recurringTasks.id, ruleId), eq(recurringTasks.organizationId, orgId))).for("update");
      if (!current) return () => sendError(res, 404, "not_found", "Recurring task not found");
      const next = { ...current, ...input };
      if (next.frequency === "weekly" && next.weekday === null) return () => sendError(res, 400, "validation_failed", "Choose the day of the week");
      if (next.frequency === "monthly" && next.dayOfMonth === null) return () => sendError(res, 400, "validation_failed", "Choose the day of the month (1 to 28)");
      if (next.autoRun && !next.assigneeEmployeeId) return () => sendError(res, 400, "validation_failed", "Choose an employee to start work automatically");
      if (input.assigneeEmployeeId) {
        const problem = await employeeProblem(tx, orgId, current.projectId, input.assigneeEmployeeId);
        if (problem) return () => sendError(res, 400, "validation_failed", problem);
      }
      // A changed schedule, or turning a rule back on, counts from now, so that it never fires for a time already past.
      const reschedule = ["frequency", "hour", "minute", "weekday", "dayOfMonth", "timezone"].some((k) => k in input) || (input.enabled === true && !current.enabled);
      const [updated] = await tx.update(recurringTasks)
        .set({ ...input, ...(reschedule ? { nextRunAt: nextRun(next, new Date()) } : {}), updatedAt: new Date() })
        .where(eq(recurringTasks.id, ruleId)).returning();
      return () => res.json(shown(updated));
    }).then((respond) => respond());
  });

  router.delete("/orgs/:orgId/recurring-tasks/:ruleId", requireRole(db, "member"), async (req, res) => {
    const { orgId, ruleId } = req.params as { orgId: string; ruleId: string };
    const deleted = isId(ruleId)
      ? await withOrg(db, orgId, (tx) => tx.delete(recurringTasks).where(and(eq(recurringTasks.id, ruleId), eq(recurringTasks.organizationId, orgId))).returning({ id: recurringTasks.id }))
      : [];
    if (!deleted.length) return sendError(res, 404, "not_found", "Recurring task not found");
    res.status(204).end();
  });

  return router;
}

/**
 * Makes the tasks of every rule that is due, and starts the employee when the rule says so. Each rule is handled in its
 * own transaction: one that fails does not hold back the others, and a rule moves to its next time even when its run could
 * not start (the task stays in the backlog and its creator is told), so that it can never fire again and again.
 * Several API processes may run this: the rule row is locked, and whoever gets it second finds it no longer due.
 */
export function createRecurringSweep(db: Db, startRun: ReturnType<typeof createRunStarter> | undefined, wake?: () => void) {
  return async function sweepRecurring(now = new Date()) {
    const due = await withWorker(db, (tx) => tx.select({ id: recurringTasks.id, organizationId: recurringTasks.organizationId }).from(recurringTasks)
      .where(and(eq(recurringTasks.enabled, true), lte(recurringTasks.nextRunAt, now))).orderBy(asc(recurringTasks.nextRunAt)).limit(100));
    for (const { id, organizationId: orgId } of due) {
      try {
        const started = await withOrg(db, orgId, async (tx) => {
          const [current] = await tx.select().from(recurringTasks).where(and(eq(recurringTasks.id, id), eq(recurringTasks.organizationId, orgId))).for("update");
          if (!current || !current.enabled || current.nextRunAt.getTime() > now.getTime()) return false;
          // Always moves forward, even if the server was off for days: one task, not one for each missed time.
          await tx.update(recurringTasks).set({ lastRunAt: now, nextRunAt: nextRun(current, now) }).where(eq(recurringTasks.id, id));
          const [project] = await tx.select({ archivedAt: projects.archivedAt }).from(projects).where(eq(projects.id, current.projectId));
          if (!project || project.archivedAt) return false;
          const [employee] = current.assigneeEmployeeId
            ? await tx.select({ status: aiEmployees.status }).from(aiEmployees).where(and(eq(aiEmployees.id, current.assigneeEmployeeId), eq(aiEmployees.organizationId, orgId)))
            : [];
          const assignee = employee && employee.status !== "fired" ? current.assigneeEmployeeId : null;
          const [{ next }] = await tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` })
            .where(eq(projects.id, current.projectId)).returning({ next: projects.nextTaskNumber });
          const [last] = await tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
            .where(and(eq(tasks.projectId, current.projectId), eq(tasks.status, "backlog"))).orderBy(desc(tasks.sortOrder)).limit(1);
          const [task] = await tx.insert(tasks).values({
            organizationId: orgId, projectId: current.projectId, number: next - 1, title: current.title, descriptionMd: current.descriptionMd,
            priority: current.priority, assigneeEmployeeId: assignee, createdByUserId: current.createdByUserId, sortOrder: (last?.sortOrder ?? 0) + 1,
            labels: ["recurring"],
          }).returning();
          if (!current.autoRun || !assignee || !startRun) return true;
          const result = await startRun(tx, orgId, task.id, {}, null);
          if ("problem" in result) {
            if (current.createdByUserId) {
              const [key] = await tx.select({ key: projects.key }).from(projects).where(eq(projects.id, current.projectId));
              await add(tx, orgId, [{
                userId: current.createdByUserId, kind: "recurring_not_started", title: `A recurring task was made but not started`,
                body: `${key?.key}-${task.number}: ${task.title}\n${result.problem.message}`, link: `/p/${current.projectId}/kanban?task=${task.id}`,
              }]);
            }
            return true;
          }
          return "started";
        });
        if (started === "started") wake?.();
      } catch (error) {
        console.error("Recurring task could not be made", id, error);
      }
    }
  };
}
