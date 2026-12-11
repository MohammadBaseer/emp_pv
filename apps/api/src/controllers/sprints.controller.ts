// Sprints: a name, a first and a last day. Tasks are planned into one (tasks.controller.ts).
import { schema, withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { findProject, selectSprints, lockProject, countSprints, insertSprint, deleteSprintById } from "../models/sprints.model.js";

const MAX_SPRINTS = 200;

const newSprint = z.strictObject({ name: z.string().trim().min(1).max(80), startDay: z.iso.date(), endDay: z.iso.date() })
  .refine((s) => s.endDay >= s.startDay, "A sprint cannot end before it starts");

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

const shown = (s: typeof schema.sprints.$inferSelect) => ({ id: s.id, name: s.name, startDay: s.startDay, endDay: s.endDay });

export function sprintController(db: Db) {
  const listSprints = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findProject(tx, orgId, projectId)).length) return null;
          return selectSprints(tx, orgId, projectId);
        })
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data: data.map(shown) });
  };

  const createSprint = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newSprint, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      const [project] = await lockProject(tx, orgId, projectId);
      if (!project) return () => notFound(res, "Project");
      const [{ total }] = await countSprints(tx, orgId, projectId);
      if (total >= MAX_SPRINTS) return () => sendError(res, 409, "conflict", `A project can have ${MAX_SPRINTS} sprints`);
      const [created] = await insertSprint(tx, orgId, projectId, input);
      return () => res.status(201).json(shown(created));
    }).then((respond) => respond());
  };

  const deleteSprint = async (req: Request, res: Response) => {
    const { orgId, sprintId } = req.params as { orgId: string; sprintId: string };
    const [gone] = isId(sprintId)
      ? await withOrg(db, orgId, (tx) => deleteSprintById(tx, orgId, sprintId))
      : [];
    if (!gone) return notFound(res, "Sprint");
    res.status(204).end();
  };

  return { listSprints, createSprint, deleteSprint };
}
