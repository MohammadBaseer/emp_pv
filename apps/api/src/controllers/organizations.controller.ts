import { randomUUID } from "node:crypto";
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { recordInOrg } from "../models/org-log.model.js";
import { type Db, isDuplicate } from "../utils/db.js";
import { parse } from "../utils/validate.js";
import { insertOrganization, insertOwner, findOrganization, selectProjects, insertProject, lockOrganizationRuns, findProject, findRunningRun, updateProjectFields, setStopped, selectProjectTasks, cancelRunsOfTasks, deleteRunJobs, returnTasksToTodo } from "../models/organizations.model.js";

const { projects } = schema;

const newOrg = z.object({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(50),
});

const newProject = z.object({
  name: z.string().trim().min(1).max(100),
  key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,9}$/),
});

const killSwitch = z.strictObject({ paused: z.boolean() });

/** The project brief is shared context every employee of the project reads. */
export const BRIEF_MAX_CHARS = 20_000;

const projectChange = z.strictObject({ name: z.string().trim().min(1).max(100).optional(), archived: z.boolean().optional(), brief: z.string().max(BRIEF_MAX_CHARS).optional() })
  .refine((change) => change.name !== undefined || change.archived !== undefined || change.brief !== undefined, "Nothing to change");

export function organizationController(db: Db) {
  const createOrganization = async (req: Request, res: Response) => {
    const input = parse(res, newOrg, req.body);
    if (!input) return;
    const id = randomUUID();
    try {
      await withOrg(db, id, async (tx) => {
        await insertOrganization(tx, id, input);
        await insertOwner(tx, id, res.locals.user.id);
      });
    } catch (error) {
      if (isDuplicate(error)) return sendError(res, 409, "conflict", "That slug is taken");
      throw error;
    }
    res.status(201).json({ id, ...input, role: "owner" });
  };

  const getOrganization = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const [org] = await withOrg(db, orgId, (tx) =>
      findOrganization(tx, orgId),
    );
    res.json({ ...org, role: res.locals.role });
  };

  const listProjects = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, (tx) =>
      selectProjects(tx, orgId),
    );
    res.json({ data });
  };

  const createProject = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, newProject, req.body);
    if (!input) return;
    try {
      const [project] = await withOrg(db, orgId, (tx) =>
        insertProject(tx, orgId, input),
      );
      res.status(201).json(project);
    } catch (error) {
      if (isDuplicate(error)) return sendError(res, 409, "conflict", "That project key is taken");
      throw error;
    }
  };

  const updateProject = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, projectChange, req.body);
    if (!input) return;
    const missing = () => sendError(res, 404, "not_found", "Project not found");
    if (!z.uuid().safeParse(projectId).success) return missing();
    const respond = await withOrg(db, orgId, async (tx) => {
      // The lock run starts take, so that a run cannot begin while its project is being archived.
      await lockOrganizationRuns(tx, orgId);
      const own = and(eq(projects.id, projectId), eq(projects.organizationId, orgId));
      const [before] = await findProject(tx, own);
      if (!before) return missing;
      const archive = input.archived === true && !before.archivedAt;
      const restore = input.archived === false && !!before.archivedAt;
      const rename = input.name !== undefined && input.name !== before.name;
      if (archive) {
        const [running] = await findRunningRun(tx, orgId, projectId);
        if (running) return () => sendError(res, 409, "conflict", "An AI employee is still working in this project. Wait or cancel the run first.");
      }
      const briefChanged = input.brief !== undefined && input.brief !== (before.brief ?? "");
      if (!archive && !restore && !rename && !briefChanged) return () => res.json(before);
      const [project] = await updateProjectFields(tx, own, rename, archive, restore, briefChanged, input);
      const log = (action: string, details: Record<string, string>) =>
        recordInOrg(tx, orgId, res.locals.user, { action, targetType: "project", targetId: projectId, details });
      if (rename) await log("project.renamed", { from: before.name, to: project!.name });
      if (briefChanged) await log("project.brief_changed", { name: project!.name });
      if (archive || restore) await log(archive ? "project.archived" : "project.restored", { name: project!.name });
      return () => res.json(project);
    });
    respond();
  };

  const setKillSwitch = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, killSwitch, req.body);
    if (!input) return;
    const missing = () => sendError(res, 404, "not_found", "Project not found");
    if (!z.uuid().safeParse(projectId).success) return missing();
    const respond = await withOrg(db, orgId, async (tx) => {
      // The lock run starts take, so that no run begins halfway through.
      await lockOrganizationRuns(tx, orgId);
      const own = and(eq(projects.id, projectId), eq(projects.organizationId, orgId));
      const [before] = await findProject(tx, own);
      if (!before) return missing;
      if (!!before.stoppedAt === input.paused) return () => res.json(before);
      const [project] = await setStopped(tx, own, input.paused);
      let cancelled = 0;
      if (input.paused) {
        // Waiting and working runs stop; an answer that arrives afterwards is thrown away.
        const working = selectProjectTasks(tx, orgId, projectId);
        const stopped = await cancelRunsOfTasks(tx, orgId, working);
        cancelled = stopped.length;
        if (cancelled) {
          await deleteRunJobs(tx, orgId, stopped.map((r) => r.id));
          await returnTasksToTodo(tx, orgId, stopped.map((r) => r.taskId));
        }
      }
      await recordInOrg(tx, orgId, res.locals.user, {
        action: input.paused ? "project.stopped" : "project.resumed", targetType: "project", targetId: projectId,
        details: { name: project!.name, ...(input.paused ? { cancelledRuns: String(cancelled) } : {}) },
      });
      return () => res.json(project);
    });
    respond();
  };

  return { createOrganization, getOrganization, listProjects, createProject, updateProject, setKillSwitch };
}
