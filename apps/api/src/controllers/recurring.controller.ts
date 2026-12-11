// Recurring tasks (workflow WF-2): a rule makes a task on a schedule (daily, weekly or monthly, at a local time in a
// time zone) and may start the assigned employee on it. The worker checks for due rules about once a minute.
import { schema, withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";
import { findEmployeeInProject, findProject, selectRules, findProjectState, countRules, insertRule, lockRule, updateRuleById, deleteRuleById } from "../models/recurring.model.js";
import { nextRun } from "../services/recurring.service.js";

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

type Rule = typeof schema.recurringTasks.$inferSelect;

const shown = (r: Rule) => ({
  id: r.id, projectId: r.projectId, title: r.title, descriptionMd: r.descriptionMd, priority: r.priority, assigneeEmployeeId: r.assigneeEmployeeId,
  frequency: r.frequency, hour: r.hour, minute: r.minute, weekday: r.weekday, dayOfMonth: r.dayOfMonth, timezone: r.timezone,
  autoRun: r.autoRun, enabled: r.enabled, nextRunAt: r.nextRunAt, lastRunAt: r.lastRunAt, createdAt: r.createdAt,
});

export function recurringController(db: Db) {
  async function employeeProblem(tx: Tx, orgId: string, projectId: string, employeeId: string | null) {
    if (!employeeId) return null;
    const [employee] = await findEmployeeInProject(tx, orgId, projectId, employeeId);
    return !employee || employee.status === "fired" ? "Assignee must be a current employee in this project" : null;
  }

  const listRules = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!isId(projectId)) return sendError(res, 404, "not_found", "Project not found");
    const data = await withOrg(db, orgId, async (tx) => {
      const [project] = await findProject(tx, orgId, projectId);
      if (!project) return null;
      return selectRules(tx, orgId, projectId);
    });
    if (!data) return sendError(res, 404, "not_found", "Project not found");
    res.json({ data: data.map(shown) });
  };

  const createRule = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, rule, req.body);
    if (!input) return;
    if (!isId(projectId)) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      const [project] = await findProjectState(tx, orgId, projectId);
      if (!project) return () => sendError(res, 404, "not_found", "Project not found");
      if (project.archivedAt) return () => sendError(res, 409, "conflict", "This project is archived");
      const problem = await employeeProblem(tx, orgId, projectId, input.assigneeEmployeeId);
      if (problem) return () => sendError(res, 400, "validation_failed", problem);
      const [{ n }] = await countRules(tx, orgId, projectId);
      if (n >= MAX_RULES) return () => sendError(res, 409, "conflict", `A project can have at most ${MAX_RULES} recurring tasks`);
      const [created] = await insertRule(tx, orgId, projectId, input, res.locals.user.id, nextRun(input, new Date()));
      return () => res.status(201).json(shown(created));
    }).then((respond) => respond());
  };

  const updateRule = async (req: Request, res: Response) => {
    const { orgId, ruleId } = req.params as { orgId: string; ruleId: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    if (!isId(ruleId)) return sendError(res, 404, "not_found", "Recurring task not found");
    await withOrg(db, orgId, async (tx) => {
      const [current] = await lockRule(tx, orgId, ruleId);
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
      const [updated] = await updateRuleById(tx, orgId, ruleId, input, (reschedule ? { nextRunAt: nextRun(next, new Date()) } : {}));
      return () => res.json(shown(updated));
    }).then((respond) => respond());
  };

  const deleteRule = async (req: Request, res: Response) => {
    const { orgId, ruleId } = req.params as { orgId: string; ruleId: string };
    const deleted = isId(ruleId)
      ? await withOrg(db, orgId, (tx) => deleteRuleById(tx, orgId, ruleId))
      : [];
    if (!deleted.length) return sendError(res, 404, "not_found", "Recurring task not found");
    res.status(204).end();
  };

  return { listRules, createRule, updateRule, deleteRule };
}
