// The bell in the app: what needs a person or what just happened, kept per person and organization. Email is a separate
// choice (approval-email.ts); these appear in the app whether or not email is set up.
import { schema, withOrg } from "@uswah/db";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import type { ToolRegistry } from "./tools/registry.js";
import { MICRO_PER_CENT, spentThisMonth, startOfMonth } from "./services/usage.service.js";

const { aiEmployees, approvals, inboxItems, memberships, projects, taskRuns, tasks, users } = schema;

/** How many items are kept per person and organization; the oldest are dropped. */
const KEPT = 100;
const SHOWN = 30;

type Item = { userId: string; kind: string; title: string; body?: string; link?: string };

/** Puts items in people's bells inside an open transaction. */
export async function add(tx: Parameters<Parameters<typeof withOrg>[2]>[0], orgId: string, items: Item[]) {
  if (!items.length) return;
  await tx.insert(inboxItems).values(items.map((item) => ({ organizationId: orgId, ...item })));
  // Keeps the table small: the newest KEPT of each person who just got something.
  for (const userId of new Set(items.map((item) => item.userId))) {
    await tx.execute(sql`delete from inbox_items where organization_id = ${orgId} and user_id = ${userId} and id not in (
      select id from inbox_items where organization_id = ${orgId} and user_id = ${userId} order by created_at desc limit ${KEPT})`);
  }
}

/** Everyone who may decide what a run asked for gets one item: an approval is waiting, or it expired. */
export async function notifyApprovers(db: Db, registry: ToolRegistry, orgId: string, runId: string, expired?: string[]) {
  await withOrg(db, orgId, async (tx) => {
    const waiting = await tx.select({
      action: approvals.action, summary: approvals.summary, projectId: approvals.projectId, taskId: approvals.taskId,
      employee: aiEmployees.name, project: projects.name, key: projects.key, number: tasks.number, title: tasks.title,
    }).from(approvals)
      .innerJoin(aiEmployees, eq(aiEmployees.id, approvals.employeeId))
      .innerJoin(projects, eq(projects.id, approvals.projectId))
      .innerJoin(tasks, eq(tasks.id, approvals.taskId))
      .where(and(eq(approvals.organizationId, orgId), eq(approvals.runId, runId),
        expired ? and(eq(approvals.status, "expired"), inArray(approvals.id, expired)) : eq(approvals.status, "pending")));
    if (!waiting.length) return;
    const [first] = waiting;
    const people = await tx.select({ userId: memberships.userId, role: memberships.role }).from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.organizationId, orgId), isNull(users.disabledAt)));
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
    const [run] = await tx.select({
      status: taskRuns.status, startedBy: taskRuns.startedBy, error: taskRuns.error, employee: aiEmployees.name,
      projectId: tasks.projectId, taskId: tasks.id, key: projects.key, number: tasks.number, title: tasks.title, createdBy: tasks.createdByUserId,
    }).from(taskRuns)
      .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
      .innerJoin(aiEmployees, eq(aiEmployees.id, taskRuns.employeeId))
      .innerJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(eq(taskRuns.id, runId), eq(taskRuns.organizationId, orgId)));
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
    const [employee] = await tx.select({ name: aiEmployees.name, budget: aiEmployees.monthlyBudgetCents, projectId: aiEmployees.projectId }).from(aiEmployees)
      .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId)));
    if (!employee?.budget || (await spentThisMonth(tx, orgId, employeeId)) < employee.budget * MICRO_PER_CENT) return;
    const title = `${employee.name} used this month's budget`;
    const people = await tx.select({ userId: memberships.userId, role: memberships.role }).from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.organizationId, orgId), isNull(users.disabledAt), inArray(memberships.role, ["owner", "admin"])));
    // Not again for the same employee in the same month.
    const told = await tx.select({ userId: inboxItems.userId }).from(inboxItems)
      .where(and(eq(inboxItems.organizationId, orgId), eq(inboxItems.kind, "budget_reached"), eq(inboxItems.title, title), gte(inboxItems.createdAt, startOfMonth())));
    const already = new Set(told.map((t) => t.userId));
    await add(tx, orgId, people.filter((p) => !already.has(p.userId)).map((p) => ({
      userId: p.userId, kind: "budget_reached", title,
      body: "No new work is started for this employee until the budget is raised or the month ends. Work already waiting for approval is not affected.",
      link: `/p/${employee.projectId}/model`,
    })));
  });
}

const read = z.strictObject({ ids: z.array(z.uuid()).max(KEPT).optional() });

export function inboxRoutes(db: Db) {
  const router = Router();
  const mine = (orgId: string, userId: string) => and(eq(inboxItems.organizationId, orgId), eq(inboxItems.userId, userId));

  router.get("/orgs/:orgId/me/inbox", requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const userId: string = res.locals.user.id;
    const { data, unread } = await withOrg(db, orgId, async (tx) => ({
      data: await tx.select().from(inboxItems).where(mine(orgId, userId)).orderBy(desc(inboxItems.createdAt)).limit(SHOWN),
      unread: (await tx.select({ n: sql<number>`count(*)::int` }).from(inboxItems).where(and(mine(orgId, userId), isNull(inboxItems.readAt))))[0]!.n,
    }));
    res.json({ data: data.map(({ id, kind, title, body, link, readAt, createdAt }) => ({ id, kind, title, body, link, read: !!readAt, createdAt })), unread });
  });

  // Marks some, or without `ids` all, of the person's own items as read.
  router.post("/orgs/:orgId/me/inbox/read", requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, read, req.body ?? {});
    if (!input) return;
    const userId: string = res.locals.user.id;
    await withOrg(db, orgId, (tx) =>
      tx.update(inboxItems).set({ readAt: new Date() })
        .where(and(mine(orgId, userId), isNull(inboxItems.readAt), input.ids ? inArray(inboxItems.id, input.ids) : undefined)));
    res.status(204).end();
  });

  return router;
}
