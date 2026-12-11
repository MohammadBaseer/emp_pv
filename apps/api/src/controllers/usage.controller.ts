// Spending controls for agent runs. Costs are estimates from the list prices in config/models.ts.
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { type Db } from "../utils/db.js";
import { findProject, selectUsageByEmployee } from "../models/usage.model.js";
import { MICRO_PER_CENT, startOfMonth, runsToday } from "../services/usage.service.js";

export function usageController(db: Db, dailyRunLimit: number) {
  const getUsage = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = z.uuid().safeParse(projectId).success
      ? await withOrg(db, orgId, async (tx) => {
          const [project] = await findProject(tx, orgId, projectId);
          if (!project) return null;
          const rows = await selectUsageByEmployee(tx, orgId, projectId, startOfMonth());
          return {
            runsToday: await runsToday(tx, orgId),
            dailyRunLimit,
            employees: rows.map((r) => ({ employeeId: r.employeeId, runs: Number(r.runs), spentCents: Number(r.cost ?? 0) / MICRO_PER_CENT })),
          };
        })
      : null;
    if (!data) return sendError(res, 404, "not_found", "Project not found");
    res.json(data);
  };

  return { getUsage };
}
