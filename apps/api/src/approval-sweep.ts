// Requests that wait too long: one reminder email, then they expire. An expired request changes nothing;
// the task goes on to review and the employee is told, so it can ask again if the work is still needed.
import { schema, withOrg, withWorker } from "@uswah/db";
import { and, eq, isNull, lte } from "drizzle-orm";
import { releaseTask } from "./approvals.js";
import { emailApprovers, type ApprovalEmail } from "./approval-email.js";
import type { ApprovalTiming } from "./approval-timing.js";
import type { Db } from "./organizations.js";
import type { ToolRegistry } from "./tools/registry.js";

const { approvals } = schema;

export async function sweepApprovals(db: Db, registry: ToolRegistry, timing: ApprovalTiming, email: ApprovalEmail | undefined, now = new Date()) {
  const before = (ms: number) => lte(approvals.createdAt, new Date(now.getTime() - ms));

  if (timing.expireAfterMs) {
    const old = await withWorker(db, (tx) => tx.select({ id: approvals.id, organizationId: approvals.organizationId })
      .from(approvals).where(and(eq(approvals.status, "pending"), before(timing.expireAfterMs))));
    for (const { id, organizationId: orgId } of old) {
      await withOrg(db, orgId, async (tx) => {
        // Locked, so that a person deciding at the same moment wins or loses cleanly.
        const [row] = await tx.select().from(approvals).where(and(eq(approvals.id, id), eq(approvals.organizationId, orgId))).for("update");
        if (!row || row.status !== "pending") return;
        await tx.update(approvals).set({ status: "expired", decidedAt: now, decisionNote: "Nobody decided in time" })
          .where(and(eq(approvals.id, id), eq(approvals.organizationId, orgId)));
        await releaseTask(tx, orgId, row.taskId);
      }).catch((error) => console.error("Approval could not be expired", id, error));
    }
  }

  if (timing.remindAfterMs && email) {
    const due = await withWorker(db, (tx) => tx.select({ id: approvals.id, organizationId: approvals.organizationId, runId: approvals.runId })
      .from(approvals).where(and(eq(approvals.status, "pending"), isNull(approvals.remindedAt), before(timing.remindAfterMs))));
    // One email per run, like the first one.
    const runs = new Map<string, { orgId: string; runId: string; ids: string[] }>();
    for (const row of due) {
      const run = runs.get(row.runId) ?? { orgId: row.organizationId, runId: row.runId, ids: [] };
      run.ids.push(row.id);
      runs.set(row.runId, run);
    }
    for (const { orgId, runId, ids } of runs.values()) {
      try {
        // Marked first: a reminder is sent at most once, even if sending fails.
        const marked = await withOrg(db, orgId, async (tx) => {
          let count = 0;
          for (const id of ids) {
            const rows = await tx.update(approvals).set({ remindedAt: now })
              .where(and(eq(approvals.id, id), eq(approvals.organizationId, orgId), eq(approvals.status, "pending"), isNull(approvals.remindedAt))).returning({ id: approvals.id });
            count += rows.length;
          }
          return count;
        });
        if (marked) await emailApprovers(db, registry, email, orgId, runId, { expireAfterMs: timing.expireAfterMs });
      } catch (error) {
        console.error("Approval reminder could not be sent", runId, error);
      }
    }
  }
}
