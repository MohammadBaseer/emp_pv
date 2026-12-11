// Spending controls for agent runs. Costs are estimates from the list prices in models.ts.
import { schema, withOrg } from "@uswah/db";
import { and, count, eq, gte, sum } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { MODELS } from "./models.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { projects, usageRecords } = schema;
type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

export const DEFAULT_DAILY_RUN_LIMIT = 50;

/** Millionths of a US dollar. A price per million tokens is the same number per token in this unit. */
export function runCost(model: string, inputTokens: number, outputTokens: number): number {
  // A model without a listed price counts at the highest one, so budgets err on the safe side.
  const price = MODELS.find((m) => m.id === model) ?? MODELS.reduce((a, b) => (b.output > a.output ? b : a));
  return Math.ceil(inputTokens * price.input + outputTokens * price.output);
}
export const MICRO_PER_CENT = 10_000;

/** Both periods are calendar periods in UTC. */
export const startOfDay = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
export const startOfMonth = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

export async function runsToday(tx: Tx, orgId: string) {
  const [row] = await tx.select({ n: count() }).from(usageRecords).where(and(eq(usageRecords.organizationId, orgId), gte(usageRecords.createdAt, startOfDay())));
  return Number(row?.n ?? 0);
}

export async function spentThisMonth(tx: Tx, orgId: string, employeeId: string) {
  const [row] = await tx.select({ total: sum(usageRecords.costMicroUsd) }).from(usageRecords)
    .where(and(eq(usageRecords.organizationId, orgId), eq(usageRecords.employeeId, employeeId), gte(usageRecords.createdAt, startOfMonth())));
  return Number(row?.total ?? 0);
}

export function usageRoutes(db: Db, dailyRunLimit: number) {
  const router = Router();

  router.get("/orgs/:orgId/projects/:projectId/usage", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = z.uuid().safeParse(projectId).success
      ? await withOrg(db, orgId, async (tx) => {
          const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
          if (!project) return null;
          const rows = await tx
            .select({ employeeId: usageRecords.employeeId, cost: sum(usageRecords.costMicroUsd), runs: count() })
            .from(usageRecords)
            .where(and(eq(usageRecords.organizationId, orgId), eq(usageRecords.projectId, projectId), gte(usageRecords.createdAt, startOfMonth())))
            .groupBy(usageRecords.employeeId);
          return {
            runsToday: await runsToday(tx, orgId),
            dailyRunLimit,
            employees: rows.map((r) => ({ employeeId: r.employeeId, runs: Number(r.runs), spentCents: Number(r.cost ?? 0) / MICRO_PER_CENT })),
          };
        })
      : null;
    if (!data) return sendError(res, 404, "not_found", "Project not found");
    res.json(data);
  });

  return router;
}
