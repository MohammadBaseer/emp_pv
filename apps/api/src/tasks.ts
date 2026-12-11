import { schema, withOrg } from "@uswah/db";
import { and, asc, desc, eq, lt, ne, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { aiEmployees, memberships, projects, sprints, taskComments, tasks } = schema;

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

export function taskRoutes(db: Db) {
  const router = Router();
  type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

  const hasProject = async (tx: Tx, orgId: string, id: string) =>
    (await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))).length > 0;

  const find = async (tx: Tx, orgId: string, id: string) =>
    (await tx.select().from(tasks).where(and(eq(tasks.id, id), eq(tasks.organizationId, orgId))))[0];

  async function assigneeProblem(tx: Tx, orgId: string, projectId: string, employeeId?: string | null, userId?: string | null) {
    if (employeeId && userId) return "A task has one assignee: an employee or a person";
    if (employeeId) {
      const [employee] = await tx.select().from(aiEmployees)
        .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)));
      if (!employee || employee.status === "fired") return "Assignee must be a current employee in this project";
    }
    if (userId) {
      const member = await tx.select().from(memberships).where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId)));
      if (!member.length) return "Assignee must be a member of this organization";
    }
    return null;
  }

  /** A sprint can only be one of the task's own project. */
  const sprintInProject = async (tx: Tx, orgId: string, projectId: string, sprintId: string) =>
    (await tx.select({ id: sprints.id }).from(sprints).where(and(eq(sprints.id, sprintId), eq(sprints.organizationId, orgId), eq(sprints.projectId, projectId)))).length > 0;

  /** Locks the project so that concurrent changes to its board order take turns. */
  const lockBoard = (tx: Tx, projectId: string) => tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("update");

  const lastPosition = async (tx: Tx, projectId: string, status: (typeof tasks.$inferSelect)["status"], excludeId?: string) => {
    const [last] = await tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
      .where(and(eq(tasks.projectId, projectId), eq(tasks.status, status), excludeId ? ne(tasks.id, excludeId) : undefined))
      .orderBy(desc(tasks.sortOrder)).limit(1);
    return (last?.sortOrder ?? 0) + 1;
  };

  router.get("/orgs/:orgId/projects/:projectId/tasks", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    if (!isId(projectId)) return notFound(res, "Project");
    const data = await withOrg(db, orgId, async (tx) => {
      if (!(await hasProject(tx, orgId, projectId))) return null;
      return tx.select().from(tasks)
        .where(and(
          eq(tasks.organizationId, orgId),
          eq(tasks.projectId, projectId),
          query.status ? eq(tasks.status, query.status) : undefined,
          query.assigneeEmployeeId ? eq(tasks.assigneeEmployeeId, query.assigneeEmployeeId) : undefined,
        ))
        .orderBy(asc(tasks.status), asc(tasks.sortOrder), asc(tasks.number));
    });
    if (!data) return notFound(res, "Project");
    res.json({ data });
  });

  router.post("/orgs/:orgId/projects/:projectId/tasks", requireRole(db, "member"), async (req, res) => {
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
      const [{ next }] = await tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + 1` })
        .where(eq(projects.id, projectId)).returning({ next: projects.nextTaskNumber });
      const [created] = await tx.insert(tasks).values({
        ...input, organizationId: orgId, projectId, number: next - 1,
        createdByUserId: res.locals.user.id, sortOrder: await lastPosition(tx, projectId, "backlog"),
      }).returning();
      return () => res.status(201).json(created);
    }).then((respond) => respond()); // respond only after the transaction has committed
  });

  router.get("/orgs/:orgId/tasks/:taskId", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const task = isId(taskId) ? await withOrg(db, orgId, (tx) => find(tx, orgId, taskId)) : undefined;
    if (!task) return notFound(res, "Task");
    res.json(task);
  });

  router.patch("/orgs/:orgId/tasks/:taskId", requireRole(db, "member"), async (req, res) => {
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
      const [updated] = await tx.update(tasks).set(input).where(eq(tasks.id, taskId)).returning();
      return () => res.json(updated);
    }).then((respond) => respond());
  });

  router.delete("/orgs/:orgId/tasks/:taskId", requireRole(db, "member"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const deleted = isId(taskId)
      ? await withOrg(db, orgId, (tx) => tx.delete(tasks).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId))).returning({ id: tasks.id }))
      : [];
    if (!deleted.length) return notFound(res, "Task");
    res.status(204).end();
  });

  // Puts the task in a column, before `beforeId` or else at the end.
  router.post("/orgs/:orgId/tasks/:taskId/move", requireRole(db, "member"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, move, req.body);
    if (!input) return;
    if (!isId(taskId)) return notFound(res, "Task");
    await withOrg(db, orgId, async (tx) => {
      const found = await find(tx, orgId, taskId);
      if (!found) return () => notFound(res, "Task");
      await lockBoard(tx, found.projectId);
      let sortOrder: number;
      if (input.beforeId) {
        const next = await find(tx, orgId, input.beforeId);
        if (!next || next.id === taskId || next.projectId !== found.projectId || next.status !== input.status) {
          return () => sendError(res, 400, "validation_failed", "beforeId must be another task in the target column");
        }
        const [previous] = await tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
          .where(and(eq(tasks.projectId, found.projectId), eq(tasks.status, input.status), ne(tasks.id, taskId), lt(tasks.sortOrder, next.sortOrder)))
          .orderBy(desc(tasks.sortOrder)).limit(1);
        // Halving the gap is enough for about 50 moves into the same spot; renumber the column if that is ever reached.
        sortOrder = previous ? (previous.sortOrder + next.sortOrder) / 2 : next.sortOrder - 1;
      } else {
        sortOrder = await lastPosition(tx, found.projectId, input.status, taskId);
      }
      const completedAt = input.status === "done" ? (found.completedAt ?? new Date()) : null;
      const [updated] = await tx.update(tasks).set({ status: input.status, sortOrder, completedAt }).where(eq(tasks.id, taskId)).returning();
      return () => res.json(updated);
    }).then((respond) => respond());
  });

  router.get("/orgs/:orgId/tasks/:taskId/comments", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const data = isId(taskId)
      ? await withOrg(db, orgId, async (tx) =>
          (await find(tx, orgId, taskId))
            ? tx.select().from(taskComments).where(eq(taskComments.taskId, taskId)).orderBy(asc(taskComments.createdAt))
            : null)
      : null;
    if (!data) return notFound(res, "Task");
    res.json({ data });
  });

  router.post("/orgs/:orgId/tasks/:taskId/comments", requireRole(db, "member"), async (req, res) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, newComment, req.body);
    if (!input) return;
    const created = isId(taskId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await find(tx, orgId, taskId))) return null;
          const [row] = await tx.insert(taskComments)
            .values({ organizationId: orgId, taskId, authorUserId: res.locals.user.id, bodyMd: input.bodyMd })
            .returning();
          return row;
        })
      : null;
    if (!created) return notFound(res, "Task");
    res.status(201).json(created);
  });

  return router;
}
