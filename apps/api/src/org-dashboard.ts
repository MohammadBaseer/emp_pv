// An organization's own overview, name and history.
import { schema, withOrg } from "@uswah/db";
import { and, count, desc, eq, gte, lt, ne, sum } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { recordInOrg } from "./models/org-log.model.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import { MICRO_PER_CENT, runsToday, startOfMonth } from "./services/usage.service.js";

const { aiEmployees, approvals, auditLog, memberships, organizations, projects, tasks, usageRecords } = schema;

const rename = z.strictObject({ name: z.string().trim().min(1).max(100) });
const page = z.object({ before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export function orgDashboardRoutes(db: Db, dailyRunLimit: number) {
  const router = Router();

  router.get("/orgs/:orgId/overview", requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, async (tx) => {
      const [members] = await tx.select({ n: count() }).from(memberships).where(eq(memberships.organizationId, orgId));
      const [work] = await tx.select({ total: count(), archived: count(projects.archivedAt) }).from(projects).where(eq(projects.organizationId, orgId));
      const staff = await tx.select({ status: aiEmployees.status, n: count() }).from(aiEmployees).where(eq(aiEmployees.organizationId, orgId)).groupBy(aiEmployees.status);
      const [open] = await tx.select({ n: count() }).from(tasks).where(and(eq(tasks.organizationId, orgId), ne(tasks.status, "done")));
      const [waiting] = await tx.select({ n: count() }).from(approvals).where(and(eq(approvals.organizationId, orgId), eq(approvals.status, "pending")));
      const [month] = await tx.select({ runs: count(), cost: sum(usageRecords.costMicroUsd) }).from(usageRecords)
        .where(and(eq(usageRecords.organizationId, orgId), gte(usageRecords.createdAt, startOfMonth())));
      const employees = (status: string) => staff.find((s) => s.status === status)?.n ?? 0;
      return {
        members: members!.n,
        projects: { active: work!.total - work!.archived, archived: work!.archived },
        employees: { active: employees("active"), paused: employees("paused") },
        openTasks: open!.n,
        pendingApprovals: waiting!.n,
        runs: { today: await runsToday(tx, orgId), dailyLimit: dailyRunLimit, month: month!.runs },
        // An estimate from list prices, like the employee budgets.
        spentThisMonthCents: Number(month!.cost ?? 0) / MICRO_PER_CENT,
      };
    });
    res.json(data);
  });

  // The web name (slug) stays, so that nothing pointing at it breaks.
  router.patch("/orgs/:orgId", requireRole(db, "admin"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, rename, req.body);
    if (!input) return;
    await withOrg(db, orgId, async (tx) => {
      const own = eq(organizations.id, orgId);
      const [before] = await tx.select({ name: organizations.name }).from(organizations).where(own).for("update");
      if (before!.name === input.name) return;
      await tx.update(organizations).set({ name: input.name }).where(own);
      await recordInOrg(tx, orgId, res.locals.user, { action: "organization.renamed", targetType: "organization", targetId: orgId, details: { from: before!.name, to: input.name } });
    });
    res.json({ id: orgId, name: input.name });
  });

  // Newest first; `before` takes the createdAt of the last entry for the next page.
  router.get("/orgs/:orgId/audit-log", requireRole(db, "admin"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, page, req.query);
    if (!input) return;
    const data = await withOrg(db, orgId, (tx) => tx
      .select({ id: auditLog.id, actorEmail: auditLog.actorEmail, action: auditLog.action, details: auditLog.details, createdAt: auditLog.createdAt })
      .from(auditLog)
      .where(and(eq(auditLog.organizationId, orgId), input.before ? lt(auditLog.createdAt, new Date(input.before)) : undefined))
      .orderBy(desc(auditLog.createdAt)).limit(input.limit));
    res.json({ data });
  });

  return router;
}
