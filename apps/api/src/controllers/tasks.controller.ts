import { schema, withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";
import { hasProject, find, sprintInProject, lockBoard, lastPosition, findEmployeeInProject, findMember, selectTasks, takeTaskNumber, insertTask, updateTaskFields, deleteTaskById, positionBefore, saveMove, selectComments, insertComment } from "../models/tasks.model.js";

const details = {
  title: z.string().trim().min(1).max(200),
  descriptionMd: z.string().max(50_000).nullable(),
  priority: z.enum(schema.taskPriority.enumValues),
  assigneeEmployeeId: z.uuid().nullable(),
  assigneeUserId: z.uuid().nullable(),
  dueAt: z.iso.datetime({ offset: true }).transform((v) => new Date(v)).nullable(),
  labels: z.array(z.string().trim().min(1).max(40)).max(20),
  sprintId: z.uuid().nullable(),
};

const newTask = z.strictObject({ ...z.object(details).partial().shape, title: details.title });

const changes = z.strictObject(details).partial().refine((c) => Object.keys(c).length > 0, { message: "Nothing to change" });

// "waiting_approval" and "failed" are set by agent runs, not by people.
const move = z.strictObject({ status: z.enum(["backlog", "todo", "in_progress", "needs_review", "done"]), beforeId: z.uuid().optional() });

const newComment = z.strictObject({ bodyMd: z.string().trim().min(1).max(10_000) });

const listQuery = z.object({ status: z.enum(schema.taskStatus.enumValues).optional(), assigneeEmployeeId: z.uuid().optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function taskController(db: Db) {
  async function assigneeProblem(tx: Tx, orgId: string, projectId: string, employeeId?: string | null, userId?: string | null) {
    if (employeeId && userId) return "A task has one assignee: an employee or a person";
    if (employeeId) {
      const [employee] = await findEmployeeInProject(tx, orgId, projectId, employeeId);
      if (!employee || employee.status === "fired") return "Assignee must be a current employee in this project";
    }
    if (userId) {
      const member = await findMember(tx, orgId, userId);
      if (!member.length) return "Assignee must be a member of this organization";
    }
    return null;
  }

  const listTasks = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const data = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
      return selectTasks(tx, orgId, projectId, query);
    });
    if (!data) return notFound(res, "Project");
    res.json({ data });
  };

  const createTask = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newTask, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return () => notFound(res, "Project");
      const problem = await assigneeProblem(tx, orgId, projectId, input.assigneeEmployeeId, input.assigneeUserId);
      if (problem) return () => sendError(res, 400, "validation_failed", problem);
      if (input.sprintId && !(await sprintInProject(tx, orgId, projectId, input.sprintId))) return () => sendError(res, 400, "validation_failed", "Choose a sprint of this project");
      // Updating the counter also locks the project row until commit.
      const [{ next }] = await takeTaskNumber(tx, orgId, projectId);
      const [created] = await insertTask(tx, orgId, projectId, input, next - 1, res.locals.user.id, await lastPosition(tx, orgId, projectId, "backlog"));
      return () => res.status(201).json(created);
    }).then((respond) => respond()); // respond only after the transaction has committed
  };

  const getTask = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const task = isId(taskId) ? await withOrg(db, orgId, (tx) => find(tx, orgId, taskId)) : undefined;
    if (!task) return notFound(res, "Task");
    res.json(task);
  };

  const updateTask = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    if (!isId(taskId)) return notFound(res, "Task");
    await withOrg(db, orgId, async (tx) => {
      const task = await find(tx, orgId, taskId);
      if (!task) return () => notFound(res, "Task");
      // Check the assignee pair as it will be after the change, but re-validate only what is being set.
      const employeeId = input.assigneeEmployeeId === undefined ? task.assigneeEmployeeId : input.assigneeEmployeeId;
      const userId = input.assigneeUserId === undefined ? task.assigneeUserId : input.assigneeUserId;
      if (input.assigneeEmployeeId || input.assigneeUserId) {
        const problem = await assigneeProblem(tx, orgId, task.projectId, employeeId, userId);
        if (problem) return () => sendError(res, 400, "validation_failed", problem);
      }
      if (input.sprintId && !(await sprintInProject(tx, orgId, task.projectId, input.sprintId))) return () => sendError(res, 400, "validation_failed", "Choose a sprint of this project");
      const [updated] = await updateTaskFields(tx, orgId, taskId, input);
      return () => res.json(updated);
    }).then((respond) => respond());
  };

  const deleteTask = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const deleted = isId(taskId)
      ? await withOrg(db, orgId, (tx) => deleteTaskById(tx, orgId, taskId))
      : [];
    if (!deleted.length) return notFound(res, "Task");
    res.status(204).end();
  };

  const moveTask = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, move, req.body);
    if (!input) return;
    if (!isId(taskId)) return notFound(res, "Task");
    await withOrg(db, orgId, async (tx) => {
      const found = await find(tx, orgId, taskId);
      if (!found) return () => notFound(res, "Task");
      await lockBoard(tx, orgId, found.projectId);
      let sortOrder: number;
      if (input.beforeId) {
        const next = await find(tx, orgId, input.beforeId);
        if (!next || next.id === taskId || next.projectId !== found.projectId || next.status !== input.status) {
          return () => sendError(res, 400, "validation_failed", "beforeId must be another task in the target column");
        }
        const [previous] = await positionBefore(tx, orgId, found.projectId, input.status, taskId, next.sortOrder);
        // Halving the gap is enough for about 50 moves into the same spot; renumber the column if that is ever reached.
        sortOrder = previous ? (previous.sortOrder + next.sortOrder) / 2 : next.sortOrder - 1;
      } else {
        sortOrder = await lastPosition(tx, orgId, found.projectId, input.status, taskId);
      }
      const completedAt = input.status === "done" ? (found.completedAt ?? new Date()) : null;
      const [updated] = await saveMove(tx, orgId, taskId, input.status, sortOrder, completedAt);
      return () => res.json(updated);
    }).then((respond) => respond());
  };

  const listComments = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const data = isId(taskId)
      ? await withOrg(db, orgId, async (tx) =>
          (await find(tx, orgId, taskId))
            ? selectComments(tx, orgId, taskId)
            : null)
      : null;
    if (!data) return notFound(res, "Task");
    res.json({ data });
  };

  const addComment = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, newComment, req.body);
    if (!input) return;
    const created = isId(taskId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await find(tx, orgId, taskId))) return null;
          const [row] = await insertComment(tx, orgId, taskId, res.locals.user.id, input.bodyMd);
          return row;
        })
      : null;
    if (!created) return notFound(res, "Task");
    res.status(201).json(created);
  };

  return { listTasks, createTask, getTask, updateTask, deleteTask, moveTask, listComments, addComment };
}
