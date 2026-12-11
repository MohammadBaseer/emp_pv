// Database queries for evals. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, desc, eq, notInArray } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { evalRuns } = schema;

export function updateEvalRun(tx: Tx, id: string, values: Partial<typeof evalRuns.$inferInsert>) {
  return tx.update(evalRuns).set(values).where(eq(evalRuns.id, id));
}

export function failInterruptedRuns(tx: Tx, active: string | undefined) {
  return tx.update(evalRuns).set({ status: "failed", error: "The server stopped before the run ended", finishedAt: new Date() })
    .where(and(eq(evalRuns.status, "running"), active ? notInArray(evalRuns.id, [active]) : undefined));
}

export function selectRecentRuns(tx: Tx) {
  return tx.select().from(evalRuns).orderBy(desc(evalRuns.createdAt)).limit(20);
}

export function insertEvalRun(tx: Tx, userId: string, model: string, caseNames: string[]) {
  return tx.insert(evalRuns).values({ startedBy: userId, model: model, cases: caseNames }).returning();
}
