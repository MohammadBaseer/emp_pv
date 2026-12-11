import { schema, withOrg } from "@uswah/db";
import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { aiEmployees, jobDescriptions, projects, runJobs, taskRuns, tasks } = schema;
const fireBody = z.strictObject({ reassignTo: z.uuid().nullable().optional() });
type Status = (typeof aiEmployees.$inferSelect)["status"];

const details = {
  name: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(120),
  specialty: z.string().trim().max(80).nullable(),
  currentFocus: z.string().trim().max(200).nullable(),
  managerId: z.uuid().nullable(),
  jobDescriptionId: z.uuid().nullable(),
  callable: z.boolean(),
  webAccess: z.boolean(),
  autonomy: z.enum(schema.autonomyLevel.enumValues),
  monthlyBudgetCents: z.number().int().min(0).max(100_000_000).nullable(),
};
const newEmployee = z
  .strictObject({
    ...z.object(details).partial().shape,
    name: details.name,
    title: details.title,
    kind: z.enum(schema.employeeKind.enumValues).default("teammate"),
    parentId: z.uuid().optional(),
  })
  .refine((e) => (e.kind === "subagent") === Boolean(e.parentId), { path: ["parentId"], message: "Subagents, and only subagents, need a parent" });
const changes = z.strictObject(details).partial().refine((c) => Object.keys(c).length > 0, { message: "Nothing to change" });
const listQuery = z.object({ status: z.enum(schema.employeeStatus.enumValues).optional(), kind: z.enum(schema.employeeKind.enumValues).optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function employeeRoutes(db: Db) {
  const router = Router();
  type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

  const find = async (tx: Tx, orgId: string, id: string) =>
    (await tx.select().from(aiEmployees).where(and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId))))[0];

  const hasProject = async (tx: Tx, orgId: string, id: string) =>
    (await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))).length > 0;

  const hasJobDescription = async (tx: Tx, orgId: string, projectId: string, id: string) =>
    (await tx.select({ id: jobDescriptions.id }).from(jobDescriptions)
      .where(and(eq(jobDescriptions.id, id), eq(jobDescriptions.organizationId, orgId), eq(jobDescriptions.projectId, projectId)))).length > 0;

  /** A manager must be a teammate in the same project, not fired, and not below the employee. */
  async function managerProblem(tx: Tx, orgId: string, projectId: string, managerId: string, employeeId?: string) {
    const seen = new Set<string>();
    let current: string | null = managerId;
    while (current && !seen.has(current)) {
      if (current === employeeId) return "That would create a reporting loop";
      seen.add(current);
      const row: typeof aiEmployees.$inferSelect | undefined = await find(tx, orgId, current);
      if (current === managerId && (!row || row.projectId !== projectId || row.kind !== "teammate" || row.status === "fired")) {
        return "Manager must be a current teammate in this project";
      }
      current = row?.managerId ?? null;
    }
    return null;
  }

  router.get("/orgs/:orgId/projects/:projectId/employees", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const data = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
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
    });
    if (!data) return notFound(res, "Project");
    res.json({ data });
  });

  router.post("/orgs/:orgId/projects/:projectId/employees", requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newEmployee, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return () => notFound(res, "Project");
      if (input.managerId) {
        const problem = await managerProblem(tx, orgId, projectId, input.managerId);
        if (problem) return () => sendError(res, 400, "validation_failed", problem);
      }
      if (input.jobDescriptionId && !(await hasJobDescription(tx, orgId, projectId, input.jobDescriptionId))) {
        return () => sendError(res, 400, "validation_failed", "Job description must belong to this project");
      }
      if (input.parentId) {
        const parent = await find(tx, orgId, input.parentId);
        if (!parent || parent.projectId !== projectId || parent.kind !== "teammate" || parent.status === "fired") {
          return () => sendError(res, 400, "validation_failed", "Parent must be a current teammate in this project");
        }
      }
      const [created] = await tx.insert(aiEmployees).values({ ...input, organizationId: orgId, projectId }).returning();
      return () => res.status(201).json(created);
    }).then((respond) => respond()); // respond only after the transaction has committed
  });

  router.get("/orgs/:orgId/employees/:id", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const employee = isId(id) ? await withOrg(db, orgId, (tx) => find(tx, orgId, id)) : undefined;
    if (!employee) return notFound(res, "Employee");
    res.json(employee);
  });

  router.patch("/orgs/:orgId/employees/:id", requireRole(db, "member"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    if (!isId(id)) return notFound(res, "Employee");
    await withOrg(db, orgId, async (tx) => {
      const employee = await find(tx, orgId, id);
      if (!employee) return () => notFound(res, "Employee");
      if (input.managerId) {
        const problem = await managerProblem(tx, orgId, employee.projectId, input.managerId, id);
        if (problem) return () => sendError(res, 400, "validation_failed", problem);
      }
      if (input.jobDescriptionId && !(await hasJobDescription(tx, orgId, employee.projectId, input.jobDescriptionId))) {
        return () => sendError(res, 400, "validation_failed", "Job description must belong to this project");
      }
      const [updated] = await tx.update(aiEmployees).set(input).where(eq(aiEmployees.id, id)).returning();
      return () => res.json(updated);
    }).then((respond) => respond());
  });

  // Lifecycle: draft → pending_approval → active ⇄ paused; active or paused → fired → active.
  const transitions: { action: string; role: "member" | "admin"; from: Status[]; set: () => Partial<typeof aiEmployees.$inferInsert> }[] = [
    { action: "submit-for-approval", role: "member", from: ["draft"], set: () => ({ status: "pending_approval" }) },
    { action: "hire", role: "admin", from: ["pending_approval"], set: () => ({ status: "active", hiredAt: new Date() }) },
    { action: "pause", role: "member", from: ["active"], set: () => ({ status: "paused", pausedAt: new Date() }) },
    { action: "resume", role: "member", from: ["paused"], set: () => ({ status: "active", pausedAt: null }) },
    { action: "fire", role: "admin", from: ["active", "paused"], set: () => ({ status: "fired", firedAt: new Date(), pausedAt: null }) },
    { action: "rehire", role: "admin", from: ["fired"], set: () => ({ status: "active", firedAt: null, hiredAt: new Date(), managerId: null }) },
  ];

  for (const { action, role, from, set } of transitions) {
    router.post(`/orgs/:orgId/employees/:id/${action}`, requireRole(db, role), async (req, res) => {
      const { orgId, id } = req.params as { orgId: string; id: string };
      if (!isId(id)) return notFound(res, "Employee");
      // Only firing takes a choice: who gets the open tasks (nobody if left out).
      const fireOptions = action === "fire" ? parse(res, fireBody, req.body ?? {}) : {};
      if (!fireOptions) return;
      await withOrg(db, orgId, async (tx) => {
        const employee = await find(tx, orgId, id);
        if (!employee) return () => notFound(res, "Employee");
        // The colleague who takes over must be an active teammate of the same project, and not someone leaving too.
        const heir = "reassignTo" in fireOptions && fireOptions.reassignTo ? await find(tx, orgId, fireOptions.reassignTo) : undefined;
        if ("reassignTo" in fireOptions && fireOptions.reassignTo && (!heir || heir.projectId !== employee.projectId || heir.status !== "active" || heir.id === id || heir.parentId === id)) {
          return () => sendError(res, 400, "validation_failed", "Open tasks can only go to an active employee of this project who is not leaving");
        }
        if (action === "rehire" && employee.parentId && (await find(tx, orgId, employee.parentId))?.status === "fired") {
          return () => sendError(res, 409, "conflict", "Rehire the parent first");
        }
        // The status condition makes concurrent transitions safe.
        const [updated] = await tx.update(aiEmployees).set(set()).where(and(eq(aiEmployees.id, id), inArray(aiEmployees.status, from))).returning();
        if (!updated) return () => sendError(res, 409, "conflict", `Cannot ${action} an employee who is ${employee.status}`);
        if (action === "fire") {
          await tx.update(aiEmployees).set({ managerId: null }).where(eq(aiEmployees.managerId, id));
          await tx.update(aiEmployees).set({ status: "fired", firedAt: new Date(), pausedAt: null }).where(eq(aiEmployees.parentId, id));
          // Open tasks of the employee and their subagents become unassigned; finished ones keep their history.
          const gone = tx.select({ id: aiEmployees.id }).from(aiEmployees).where(or(eq(aiEmployees.id, id), eq(aiEmployees.parentId, id)));
          // Work that is going on for them stops: an answer that arrives later is thrown away.
          const running = await tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() })
            .where(and(eq(taskRuns.organizationId, orgId), inArray(taskRuns.employeeId, gone), eq(taskRuns.status, "running"))).returning({ id: taskRuns.id, taskId: taskRuns.taskId });
          if (running.length) await tx.delete(runJobs).where(inArray(runJobs.runId, running.map((r) => r.id)));
          await tx.update(tasks).set({ assigneeEmployeeId: heir?.id ?? null }).where(and(inArray(tasks.assigneeEmployeeId, gone), ne(tasks.status, "done")));
          if (running.length) await tx.update(tasks).set({ status: "todo" }).where(and(inArray(tasks.id, running.map((r) => r.taskId)), eq(tasks.status, "in_progress")));
        }
        return () => res.json(updated);
      }).then((respond) => respond());
    });
  }

  return router;
}
