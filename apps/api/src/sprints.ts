// Sprints: a name, a first and a last day. Tasks are planned into one (tasks.ts).
import { schema, withOrg } from "@uswah/db";
import { and, asc, count, eq } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { projects, sprints } = schema;

const MAX_SPRINTS = 200;
const newSprint = z.strictObject({ name: z.string().trim().min(1).max(80), startDay: z.iso.date(), endDay: z.iso.date() })
  .refine((s) => s.endDay >= s.startDay, "A sprint cannot end before it starts");

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);
const shown = (s: typeof sprints.$inferSelect) => ({ id: s.id, name: s.name, startDay: s.startDay, endDay: s.endDay });

export function sprintRoutes(db: Db) {
  const router = Router();
  const list = "/orgs/:orgId/projects/:projectId/sprints";

  router.get(list, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)))).length) return null;
          return tx.select().from(sprints).where(and(eq(sprints.projectId, projectId), eq(sprints.organizationId, orgId))).orderBy(asc(sprints.startDay), asc(sprints.createdAt));
        })
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data: data.map(shown) });
  });

  router.post(list, requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newSprint, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");
      if (!project) return () => notFound(res, "Project");
      const [{ total }] = await tx.select({ total: count() }).from(sprints).where(and(eq(sprints.projectId, projectId), eq(sprints.organizationId, orgId)));
      if (total >= MAX_SPRINTS) return () => sendError(res, 409, "conflict", `A project can have ${MAX_SPRINTS} sprints`);
      const [created] = await tx.insert(sprints).values({ ...input, organizationId: orgId, projectId }).returning();
      return () => res.status(201).json(shown(created));
    }).then((respond) => respond());
  });

  // Its tasks stay; they are just no longer planned into a sprint.
  router.delete("/orgs/:orgId/sprints/:sprintId", requireRole(db, "member"), async (req, res) => {
    const { orgId, sprintId } = req.params as { orgId: string; sprintId: string };
    const [gone] = isId(sprintId)
      ? await withOrg(db, orgId, (tx) => tx.delete(sprints).where(and(eq(sprints.id, sprintId), eq(sprints.organizationId, orgId))).returning({ id: sprints.id }))
      : [];
    if (!gone) return notFound(res, "Sprint");
    res.status(204).end();
  });

  return router;
}
