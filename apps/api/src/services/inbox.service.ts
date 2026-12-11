import { withOrg } from "@uswah/db";
import { type Db } from "../utils/db.js";
import { type ToolRegistry } from "../tools/registry.js";
import { MICRO_PER_CENT, spentThisMonth, startOfMonth } from "../services/usage.service.js";
import { insertItems, dropOldItems, selectRunRequests, selectActiveMembers, selectEndedRun, findEmployeeBudget, selectActiveAdmins, selectToldAboutBudget } from "../models/inbox.model.js";

/** How many items are kept per person and organization; the oldest are dropped. */
export const KEPT = 100;

export const SHOWN = 30;

export type Item = { userId: string; kind: string; title: string; body?: string; link?: string };

/** Puts items in people's bells inside an open transaction. */
export async function add(tx: Parameters<Parameters<typeof withOrg>[2]>[0], orgId: string, items: Item[]) {
  if (!items.length) return;
  await insertItems(tx, orgId, items);
  // Keeps the table small: the newest KEPT of each person who just got something.
  for (const userId of new Set(items.map((item) => item.userId))) {
    await dropOldItems(tx, orgId, userId, KEPT);
  }
}

/** Everyone who may decide what a run asked for gets one item: an approval is waiting, or it expired. */
export async function notifyApprovers(db: Db, registry: ToolRegistry, orgId: string, runId: string, expired?: string[]) {
  await withOrg(db, orgId, async (tx) => {
    const waiting = await selectRunRequests(tx, orgId, runId, expired);
    if (!waiting.length) return;
    const [first] = waiting;
    const people = await selectActiveMembers(tx, orgId);
    await add(tx, orgId, people.flatMap((person) => {
      // Only what this person may decide, so that nobody is called to a button they cannot press.
      const theirs = waiting.filter((request) => registry.mayDecide(request.action, person.role));
      if (!theirs.length) return [];
      return [{
        userId: person.userId,
        kind: expired ? "approval_expired" : "approval_waiting",
        title: expired ? `A request from ${first.employee} expired` : `${first.employee} is waiting for your approval`,
        body: `${first.key}-${first.number}: ${first.title}\n${theirs.map((request) => `- ${request.summary}`).join("\n")}`,
        link: expired ? `/p/${first.projectId}/kanban?task=${first.taskId}` : `/p/${first.projectId}/approvals`,
      }];
    }));
  });
}

/** The person who started the run (or, for one started by a rule, who made the task) hears that it finished or failed. */
export async function notifyRunEnded(db: Db, orgId: string, runId: string) {
  await withOrg(db, orgId, async (tx) => {
    const [run] = await selectEndedRun(tx, orgId, runId);
    const to = run?.startedBy ?? run?.createdBy;
    if (!run || !to || (run.status !== "succeeded" && run.status !== "failed")) return;
    const ok = run.status === "succeeded";
    await add(tx, orgId, [{
      userId: to,
      kind: ok ? "run_finished" : "run_failed",
      title: ok ? `${run.employee} finished ${run.key}-${run.number}` : `${run.employee} could not finish ${run.key}-${run.number}`,
      body: ok ? `${run.title}\nThe answer is ready for your review.` : `${run.title}\n${run.error ?? "The run failed."}`,
      link: `/p/${run.projectId}/kanban?task=${run.taskId}`,
    }]);
  });
}

/**
 * Owners and admins hear once a month per employee that the monthly budget is used up: from then on the employee starts
 * no new run until the budget is raised or the month ends.
 */
export async function notifyBudget(db: Db, orgId: string, employeeId: string) {
  await withOrg(db, orgId, async (tx) => {
    const [employee] = await findEmployeeBudget(tx, orgId, employeeId);
    if (!employee?.budget || (await spentThisMonth(tx, orgId, employeeId)) < employee.budget * MICRO_PER_CENT) return;
    const title = `${employee.name} used this month's budget`;
    const people = await selectActiveAdmins(tx, orgId);
    // Not again for the same employee in the same month.
    const told = await selectToldAboutBudget(tx, orgId, title, startOfMonth());
    const already = new Set(told.map((t) => t.userId));
    await add(tx, orgId, people.filter((p) => !already.has(p.userId)).map((p) => ({
      userId: p.userId, kind: "budget_reached", title,
      body: "No new work is started for this employee until the budget is raised or the month ends. Work already waiting for approval is not affected.",
      link: `/p/${employee.projectId}/model`,
    })));
  });
}
