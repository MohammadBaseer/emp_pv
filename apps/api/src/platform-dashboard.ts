// What platform admins see about the platform as a whole. Read-only. Of customers' work, only project
// names: nothing here opens tasks, employees or documents.
import { schema, withPlatformAdmin } from "@uswah/db";
import { and, asc, count, desc, eq, gt, ilike, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { type Db } from "./utils/db.js";
import type { Platform } from "./services/platform.service.js";

const { invitations, memberships, organizations, platformInvitations: signups, projects, users } = schema;

export const paging = {
  q: z.string().trim().max(254).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
const projectList = z.object({ ...paging, state: z.enum(["active", "archived"]).optional() });
const invitationList = z.object({ ...paging, status: z.enum(["pending", "accepted", "expired", "revoked"]).optional() });

/** A search that matches the text literally. */
export const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** How the server is set up. These come from its environment, so the dashboard only shows them. */
export interface ServerSettings {
  signupMode: string;
  dailyRunLimit: number;
  model: string | null;
  email: boolean;
  githubReady: () => Promise<boolean>;
}

export function platformDashboardRoutes(db: Db, platform: Platform, settings: ServerSettings) {
  const router = Router();
  const only: RequestHandler = async (_req, res, next) => {
    if (!(await platform.roleOf(res.locals.user))) return sendError(res, 404, "not_found", "Route not found");
    next();
  };

  router.get("/admin/overview", only, async (_req, res) => {
    const [people] = await db.select({ total: count(), disabled: count(users.disabledAt) }).from(users);
    const data = await withPlatformAdmin(db, async (tx) => {
      const [orgs] = await tx.select({ total: count(), suspended: count(organizations.suspendedAt) }).from(organizations);
      const [work] = await tx.select({ total: count(), archived: count(projects.archivedAt) }).from(projects);
      const now = new Date();
      const [members] = await tx.select({ n: count() }).from(invitations)
        .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, now)));
      const [owners] = await tx.select({ n: count() }).from(signups)
        .where(and(isNull(signups.acceptedAt), isNull(signups.revokedAt), gt(signups.expiresAt, now)));
      return { organizations: orgs!, projects: work!, pendingInvitations: members!.n + owners!.n };
    });
    res.json({ users: people, ...data });
  });

  router.get("/admin/organizations/:id", only, async (req, res) => {
    const missing = () => sendError(res, 404, "not_found", "Organization not found");
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return missing();
    const found = await withPlatformAdmin(db, async (tx) => {
      const [organization] = await tx.select({
        id: organizations.id, name: organizations.name, slug: organizations.slug, plan: organizations.plan, status: organizations.status,
        createdAt: organizations.createdAt, suspendedAt: organizations.suspendedAt, suspensionReason: organizations.suspensionReason,
      }).from(organizations).where(eq(organizations.id, id.data));
      if (!organization) return null;
      const members = await tx.select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, disabledAt: users.disabledAt })
        .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.organizationId, id.data)).orderBy(asc(users.name));
      const list = await tx.select({ id: projects.id, name: projects.name, key: projects.key, createdAt: projects.createdAt, archivedAt: projects.archivedAt })
        .from(projects).where(eq(projects.organizationId, id.data)).orderBy(asc(projects.name));
      const open = await tx.select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt })
        .from(invitations).where(and(eq(invitations.organizationId, id.data), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
        .orderBy(desc(invitations.createdAt));
      return { ...organization, members, projects: list, invitations: open };
    });
    if (!found) return missing();
    res.json(found);
  });

  router.get("/admin/projects", only, async (req, res) => {
    const input = parse(res, projectList, req.query);
    if (!input) return;
    const where = and(
      input.q ? or(ilike(projects.name, like(input.q)), ilike(organizations.name, like(input.q))) : undefined,
      input.state === "archived" ? isNotNull(projects.archivedAt) : input.state === "active" ? isNull(projects.archivedAt) : undefined,
    );
    const result = await withPlatformAdmin(db, async (tx) => {
      const data = await tx.select({
        id: projects.id, name: projects.name, key: projects.key, createdAt: projects.createdAt, archivedAt: projects.archivedAt,
        organizationId: organizations.id, organization: organizations.name,
      }).from(projects).innerJoin(organizations, eq(organizations.id, projects.organizationId))
        .where(where).orderBy(desc(projects.createdAt), asc(projects.id)).limit(input.limit).offset(input.offset);
      const [all] = await tx.select({ n: count() }).from(projects).innerJoin(organizations, eq(organizations.id, projects.organizationId)).where(where);
      return { data, total: all!.n };
    });
    res.json(result);
  });

  // Invitations into an existing organization. Invitations to start one are at /admin/invitations.
  router.get("/admin/member-invitations", only, async (req, res) => {
    const input = parse(res, invitationList, req.query);
    if (!input) return;
    const now = new Date();
    const open = and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt));
    const byStatus = {
      accepted: isNotNull(invitations.acceptedAt),
      revoked: and(isNull(invitations.acceptedAt), isNotNull(invitations.revokedAt)),
      pending: and(open, gt(invitations.expiresAt, now)),
      expired: and(open, lte(invitations.expiresAt, now)),
    };
    const where = and(
      input.status ? byStatus[input.status] : undefined,
      input.q ? or(ilike(sql`${invitations.email}::text`, like(input.q)), ilike(organizations.name, like(input.q))) : undefined,
    );
    const result = await withPlatformAdmin(db, async (tx) => {
      const rows = await tx.select({
        id: invitations.id, email: invitations.email, role: invitations.role, createdAt: invitations.createdAt, expiresAt: invitations.expiresAt,
        acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt, organizationId: organizations.id, organization: organizations.name,
      }).from(invitations).innerJoin(organizations, eq(organizations.id, invitations.organizationId))
        .where(where).orderBy(desc(invitations.createdAt), asc(invitations.id)).limit(input.limit).offset(input.offset);
      const [all] = await tx.select({ n: count() }).from(invitations).innerJoin(organizations, eq(organizations.id, invitations.organizationId)).where(where);
      return { rows, total: all!.n };
    });
    res.json({
      total: result.total,
      data: result.rows.map(({ acceptedAt, revokedAt, ...row }) => ({
        ...row, status: acceptedAt ? "accepted" : revokedAt ? "revoked" : row.expiresAt.getTime() <= Date.now() ? "expired" : "pending",
      })),
    });
  });

  router.get("/admin/settings", only, async (_req, res) => {
    const { githubReady, ...shown } = settings;
    res.json({ ...shown, github: await githubReady(), listedAdmins: platform.listed.length });
  });

  return router;
}
