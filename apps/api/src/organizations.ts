import { randomUUID } from "node:crypto";
import { schema, withOrg, withUser } from "@crew/db";
import { and, asc, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { sendError } from "./http.js";

export type Db = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

const { memberships, organizations, projects } = schema;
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

export const isDuplicate = (error: unknown) => (error as { cause?: { code?: string } })?.cause?.code === "23505";

export function listMemberships(db: Db, userId: string) {
  return withUser(db, userId, (tx) =>
    tx
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, role: memberships.role })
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
        .select({ role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.organizationId, orgId.data), eq(memberships.userId, res.locals.user.id))),
    );
    if (!membership) return sendError(res, 404, "not_found", "Organization not found");
    if (ROLES.indexOf(membership.role) < ROLES.indexOf(minimum)) {
      return sendError(res, 403, "forbidden", `Requires the ${minimum} role`);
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

  const projectFields = { id: projects.id, name: projects.name, key: projects.key };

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

  return router;
}
