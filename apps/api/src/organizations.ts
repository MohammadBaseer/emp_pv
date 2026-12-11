import { randomUUID } from "node:crypto";
import { schema, withOrg, withUser } from "@uswah/db";
import { and, asc, eq, sql, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { sendError } from "./http.js";
import { recordInOrg } from "./models/org-log.model.js";

export type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

const { memberships, organizations, projects, taskRuns, tasks, runJobs } = schema;
const ROLES = ["viewer", "member", "admin", "owner"] as const;
type Role = (typeof ROLES)[number];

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

export const isDuplicate = (error: unknown) => (error as { cause?: { code?: string } })?.cause?.code === "23505";

export function listMemberships(db: Db, userId: string) {
  return withUser(db, userId, (tx) =>
    tx
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, role: memberships.role, status: organizations.status })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(organizations.name)),
  );
}

/** Requires at least `minimum` role in :orgId. Non-members get 404, so IDs are not confirmed to them. */
export function requireRole(db: Db, minimum: Role): RequestHandler<{ orgId: string }> {
  return async (req, res, next) => {
    const orgId = z.uuid().safeParse(req.params.orgId);
    if (!orgId.success) return sendError(res, 404, "not_found", "Organization not found");
    const [membership] = await withOrg(db, orgId.data, (tx) =>
      tx
        .select({ role: memberships.role, status: organizations.status })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(and(eq(memberships.organizationId, orgId.data), eq(memberships.userId, res.locals.user.id))),
    );
    if (!membership) return sendError(res, 404, "not_found", "Organization not found");
    if (ROLES.indexOf(membership.role) < ROLES.indexOf(minimum)) {
      return sendError(res, 403, "forbidden", `Requires the ${minimum} role`);
    }
    // A suspended organization can be read, not changed.
    if (membership.status !== "active" && !["GET", "HEAD"].includes(req.method)) {
      return sendError(res, 403, "organization_suspended", "This organization is suspended. Nothing can be changed until it is reactivated.");
    }
    res.locals.role = membership.role;
    next();
  };
}

export function parse<T>(res: Response, shape: z.ZodType<T>, body: unknown): T | null {
  const result = shape.safeParse(body);
  if (result.success) return result.data;
  sendError(res, 400, "validation_failed", "Invalid request", result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return null;
}

export function organizationRoutes(db: Db) {
  const router = Router();

  router.post("/orgs", async (req, res) => {
    const input = parse(res, newOrg, req.body);
    if (!input) return;
    const id = randomUUID();
    try {
      await withOrg(db, id, async (tx) => {
        await tx.insert(organizations).values({ id, ...input });
        await tx.insert(memberships).values({ organizationId: id, userId: res.locals.user.id, role: "owner" });
      });
    } catch (error) {
      if (isDuplicate(error)) return sendError(res, 409, "conflict", "That slug is taken");
      throw error;
    }
    res.status(201).json({ id, ...input, role: "owner" });
  });

  router.get("/orgs/:orgId", requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const [org] = await withOrg(db, orgId, (tx) =>
      tx.select({ id: organizations.id, name: organizations.name, slug: organizations.slug }).from(organizations).where(eq(organizations.id, orgId)),
    );
    res.json({ ...org, role: res.locals.role });
  });

  const projectFields = { id: projects.id, name: projects.name, key: projects.key, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt, brief: projects.briefMd };

  router.get("/orgs/:orgId/projects", requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, (tx) =>
      tx.select(projectFields).from(projects).where(eq(projects.organizationId, orgId)).orderBy(asc(projects.name)),
    );
    res.json({ data });
  });

  router.post("/orgs/:orgId/projects", requireRole(db, "admin"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, newProject, req.body);
    if (!input) return;
    try {
      const [project] = await withOrg(db, orgId, (tx) =>
        tx.insert(projects).values({ organizationId: orgId, ...input }).returning(projectFields),
      );
      res.status(201).json(project);
    } catch (error) {
      if (isDuplicate(error)) return sendError(res, 409, "conflict", "That project key is taken");
      throw error;
    }
  });

  // Rename, archive or restore. The key stays, because task numbers are shown with it.
  router.patch("/orgs/:orgId/projects/:projectId", requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, projectChange, req.body);
    if (!input) return;
    const missing = () => sendError(res, 404, "not_found", "Project not found");
    if (!z.uuid().safeParse(projectId).success) return missing();
    const respond = await withOrg(db, orgId, async (tx) => {
      // The lock run starts take, so that a run cannot begin while its project is being archived.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
      const own = and(eq(projects.id, projectId), eq(projects.organizationId, orgId));
      const [before] = await tx.select(projectFields).from(projects).where(own);
      if (!before) return missing;
      const archive = input.archived === true && !before.archivedAt;
      const restore = input.archived === false && !!before.archivedAt;
      const rename = input.name !== undefined && input.name !== before.name;
      if (archive) {
        const [running] = await tx.select({ id: taskRuns.id }).from(taskRuns)
          .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
          .where(and(eq(taskRuns.organizationId, orgId), eq(tasks.projectId, projectId), eq(taskRuns.status, "running"))).limit(1);
        if (running) return () => sendError(res, 409, "conflict", "An AI employee is still working in this project. Wait or cancel the run first.");
      }
      const briefChanged = input.brief !== undefined && input.brief !== (before.brief ?? "");
      if (!archive && !restore && !rename && !briefChanged) return () => res.json(before);
      const [project] = await tx.update(projects)
        .set({ ...(rename ? { name: input.name } : {}), ...(archive ? { archivedAt: new Date() } : {}), ...(restore ? { archivedAt: null } : {}), ...(briefChanged ? { briefMd: input.brief || null } : {}) })
        .where(own).returning(projectFields);
      const log = (action: string, details: Record<string, string>) =>
        recordInOrg(tx, orgId, res.locals.user, { action, targetType: "project", targetId: projectId, details });
      if (rename) await log("project.renamed", { from: before.name, to: project!.name });
      if (briefChanged) await log("project.brief_changed", { name: project!.name });
      if (archive || restore) await log(archive ? "project.archived" : "project.restored", { name: project!.name });
      return () => res.json(project);
    });
    respond();
  });

  // The kill switch: stops every AI employee of one project until it is turned off again.
  router.post("/orgs/:orgId/projects/:projectId/kill-switch", requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, killSwitch, req.body);
    if (!input) return;
    const missing = () => sendError(res, 404, "not_found", "Project not found");
    if (!z.uuid().safeParse(projectId).success) return missing();
    const respond = await withOrg(db, orgId, async (tx) => {
      // The lock run starts take, so that no run begins halfway through.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
      const own = and(eq(projects.id, projectId), eq(projects.organizationId, orgId));
      const [before] = await tx.select(projectFields).from(projects).where(own);
      if (!before) return missing;
      if (!!before.stoppedAt === input.paused) return () => res.json(before);
      const [project] = await tx.update(projects).set({ stoppedAt: input.paused ? new Date() : null }).where(own).returning(projectFields);
      let cancelled = 0;
      if (input.paused) {
        // Waiting and working runs stop; an answer that arrives afterwards is thrown away.
        const working = tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, projectId)));
        const stopped = await tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() })
          .where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.status, "running"), inArray(taskRuns.taskId, working)))
          .returning({ id: taskRuns.id, taskId: taskRuns.taskId });
        cancelled = stopped.length;
        if (cancelled) {
          await tx.delete(runJobs).where(and(eq(runJobs.organizationId, orgId), inArray(runJobs.runId, stopped.map((r) => r.id))));
          await tx.update(tasks).set({ status: "todo" })
            .where(and(eq(tasks.organizationId, orgId), inArray(tasks.id, stopped.map((r) => r.taskId)), eq(tasks.status, "in_progress")));
        }
      }
      await recordInOrg(tx, orgId, res.locals.user, {
        action: input.paused ? "project.stopped" : "project.resumed", targetType: "project", targetId: projectId,
        details: { name: project!.name, ...(input.paused ? { cancelledRuns: String(cancelled) } : {}) },
      });
      return () => res.json(project);
    });
    respond();
  });

  return router;
}
