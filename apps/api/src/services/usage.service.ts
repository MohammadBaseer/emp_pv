import { MODELS } from "../config/models.js";
import { type Tx } from "../tools/types.js";
import { countUsageSince, sumEmployeeUsageSince } from "../models/usage.model.js";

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
  const [row] = await countUsageSince(tx, orgId, startOfDay());
  return Number(row?.n ?? 0);
}

export async function spentThisMonth(tx: Tx, orgId: string, employeeId: string) {
  const [row] = await sumEmployeeUsageSince(tx, orgId, employeeId, startOfMonth());
  return Number(row?.total ?? 0);
}
