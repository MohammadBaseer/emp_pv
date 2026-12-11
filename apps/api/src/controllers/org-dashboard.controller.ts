// An organization's own overview, name and history.
import { schema, withOrg } from "@uswah/db";
import { eq } from "drizzle-orm";
import { type Request, type Response } from "express";
import { z } from "zod";
import { recordInOrg } from "../models/org-log.model.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { MICRO_PER_CENT, runsToday, startOfMonth } from "../services/usage.service.js";
import { countMembers, countProjects, countEmployeesByStatus, countOpenTasks, countPendingApprovals, sumUsageSince, lockOrganizationName, updateOrganizationName, selectAuditLog } from "../models/org-dashboard.model.js";

const { organizations } = schema;

const rename = z.strictObject({ name: z.string().trim().min(1).max(100) });

const page = z.object({ before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });

export function orgDashboardController(db: Db, dailyRunLimit: number) {
  const getOverview = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, async (tx) => {
      const [members] = await countMembers(tx, orgId);
      const [work] = await countProjects(tx, orgId);
      const staff = await countEmployeesByStatus(tx, orgId);
      const [open] = await countOpenTasks(tx, orgId);
      const [waiting] = await countPendingApprovals(tx, orgId);
      const [month] = await sumUsageSince(tx, orgId, startOfMonth());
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
  };

  const renameOrganization = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, rename, req.body);
    if (!input) return;
    await withOrg(db, orgId, async (tx) => {
      const own = eq(organizations.id, orgId);
      const [before] = await lockOrganizationName(tx, own);
      if (before!.name === input.name) return;
      await updateOrganizationName(tx, own, input.name);
      await recordInOrg(tx, orgId, res.locals.user, { action: "organization.renamed", targetType: "organization", targetId: orgId, details: { from: before!.name, to: input.name } });
    });
    res.json({ id: orgId, name: input.name });
  };

  const getAuditLog = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, page, req.query);
    if (!input) return;
    const data = await withOrg(db, orgId, (tx) => selectAuditLog(tx, orgId, input));
    res.json({ data });
  };

  return { getOverview, renameOrganization, getAuditLog };
}
