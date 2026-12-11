import { schema, withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";
import { Status, find, hasProject, hasJobDescription, selectEmployees, insertEmployee, updateEmployeeById, moveStatus, clearManager, fireSubagents, selectLeaving, cancelRunsOf, deleteRunJobs, reassignOpenTasks, returnTasksToTodo } from "../models/employees.model.js";

const fireBody = z.strictObject({ reassignTo: z.uuid().nullable().optional() });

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

export function employeeController(db: Db) {
  /** A manager must be a teammate in the same project, not fired, and not below the employee. */
  async function managerProblem(tx: Tx, orgId: string, projectId: string, managerId: string, employeeId?: string) {
    const seen = new Set<string>();
    let current: string | null = managerId;
    while (current && !seen.has(current)) {
      if (current === employeeId) return "That would create a reporting loop";
      seen.add(current);
      const row: typeof schema.aiEmployees.$inferSelect | undefined = await find(tx, orgId, current);
      if (current === managerId && (!row || row.projectId !== projectId || row.kind !== "teammate" || row.status === "fired")) {
        return "Manager must be a current teammate in this project";
      }
      current = row?.managerId ?? null;
    }
    return null;
  }

  const listEmployees = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const data = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
      return selectEmployees(tx, orgId, projectId, query);
    });
    if (!data) return notFound(res, "Project");
    res.json({ data });
  };

  const createEmployee = async (req: Request, res: Response) => {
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
      const [created] = await insertEmployee(tx, orgId, projectId, input);
      return () => res.status(201).json(created);
    }).then((respond) => respond()); // respond only after the transaction has committed
  };

  const getEmployee = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const employee = isId(id) ? await withOrg(db, orgId, (tx) => find(tx, orgId, id)) : undefined;
    if (!employee) return notFound(res, "Employee");
    res.json(employee);
  };

  const updateEmployee = async (req: Request, res: Response) => {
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
      const [updated] = await updateEmployeeById(tx, orgId, id, input);
      return () => res.json(updated);
    }).then((respond) => respond());
  };

  const changeStatus = (action: string, from: Status[], set: () => Partial<typeof schema.aiEmployees.$inferInsert>) => async (req: Request, res: Response) => {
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
      const [updated] = await moveStatus(tx, orgId, id, set(), from);
      if (!updated) return () => sendError(res, 409, "conflict", `Cannot ${action} an employee who is ${employee.status}`);
      if (action === "fire") {
        await clearManager(tx, orgId, id);
        await fireSubagents(tx, orgId, id);
        // Open tasks of the employee and their subagents become unassigned; finished ones keep their history.
        const gone = selectLeaving(tx, orgId, id);
        // Work that is going on for them stops: an answer that arrives later is thrown away.
        const running = await cancelRunsOf(tx, orgId, gone);
        if (running.length) await deleteRunJobs(tx, orgId, running.map((r) => r.id));
        await reassignOpenTasks(tx, orgId, gone, heir?.id ?? null);
        if (running.length) await returnTasksToTodo(tx, orgId, running.map((r) => r.taskId));
      }
      return () => res.json(updated);
    }).then((respond) => respond());
  };

  return { listEmployees, createEmployee, getEmployee, updateEmployee, changeStatus };
}
