// What an AI employee asks to do and a person decides. So far one action: adding subtasks.
// Nothing happens until someone approves; the model is not called again afterwards.
import { schema, withOrg } from "@crew/db";
import { and, desc, eq, sql } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./http.js";
import type { Tool, ToolCall } from "./llm.js";
import { parse, requireRole, type Db } from "./organizations.js";

const { approvals, projects, taskComments, tasks } = schema;

export const MAX_SUBTASKS = 10;

export const PROPOSE_SUBTASKS: Tool = {
  name: "propose_subtasks",
  description: `Ask your team to add up to ${MAX_SUBTASKS} subtasks to this task. A person decides; nothing is created until they approve. Use it only when the work should be split into separate steps.`,
  parameters: {
    type: "object",
    properties: {
      subtasks: {
        type: "array",
        items: {
          type: "object",
          properties: { title: { type: "string" }, description: { type: "string" } },
          required: ["title"],
        },
      },
    },
    required: ["subtasks"],
  },
};

const subtask = z.strictObject({ title: z.string().trim().min(1).max(200), description: z.string().trim().max(5_000).optional() });
const subtaskList = z.array(subtask).min(1).max(MAX_SUBTASKS);
export type Subtask = z.infer<typeof subtask>;

/** Reads what the model asked for. Its output is not trusted: unusable entries are dropped and long text is cut. */
export function proposedSubtasks(calls: ToolCall[] = []): Subtask[] {
  const text = (value: unknown, length: number) => (typeof value === "string" ? value.trim().slice(0, length) : "");
  return calls
    .filter((call) => call.name === PROPOSE_SUBTASKS.name)
    .flatMap((call) => (Array.isArray(call.args.subtasks) ? (call.args.subtasks as unknown[]) : []))
    .flatMap((entry) => {
      const { title, description } = (entry ?? {}) as Record<string, unknown>;
      const named = text(title, 200);
      return named ? [{ title: named, description: text(description, 5_000) || undefined }] : [];
    })
    .slice(0, MAX_SUBTASKS);
}

const decision = z.strictObject({
  decision: z.enum(["approve", "reject"]),
  /** Replaces what was proposed. */
  subtasks: subtaskList.optional(),
  note: z.string().trim().max(10_000).optional(),
});
const listQuery = z.object({ status: z.enum(schema.approvalStatus.enumValues).optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function approvalRoutes(db: Db) {
  const router = Router();

  router.get("/orgs/:orgId/projects/:projectId/approvals", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
          if (!project) return null;
          return tx.select().from(approvals)
            .where(and(eq(approvals.organizationId, orgId), eq(approvals.projectId, projectId), query.status ? eq(approvals.status, query.status) : undefined))
            .orderBy(desc(approvals.createdAt)).limit(100);
        })
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data });
  });

  router.post("/orgs/:orgId/approvals/:approvalId/decide", requireRole(db, "member"), async (req, res) => {
    const { orgId, approvalId } = req.params as { orgId: string; approvalId: string };
    const input = parse(res, decision, req.body);
    if (!input) return;
    if (!isId(approvalId)) return notFound(res, "Approval");
    await withOrg(db, orgId, async (tx) => {
      const own = and(eq(approvals.id, approvalId), eq(approvals.organizationId, orgId));
      // The row lock stops two people from approving the same request twice.
      const [approval] = await tx.select().from(approvals).where(own).for("update");
      if (!approval) return () => notFound(res, "Approval");
      if (approval.status !== "pending") return () => sendError(res, 409, "conflict", "This request has already been decided");

      const approved = input.decision === "approve";
      if (approved) {
        const list = input.subtasks ?? approval.payload.subtasks;
        // Updating the counter also locks the project row until commit.
        const [{ next }] = await tx.update(projects).set({ nextTaskNumber: sql`${projects.nextTaskNumber} + ${list.length}` })
          .where(eq(projects.id, approval.projectId)).returning({ next: projects.nextTaskNumber });
        const [last] = await tx.select({ sortOrder: tasks.sortOrder }).from(tasks)
          .where(and(eq(tasks.projectId, approval.projectId), eq(tasks.status, "backlog"))).orderBy(desc(tasks.sortOrder)).limit(1);
        await tx.insert(tasks).values(list.map((s, i) => ({
          organizationId: orgId, projectId: approval.projectId, parentTaskId: approval.taskId, number: next - list.length + i,
          title: s.title, descriptionMd: s.description ?? null, createdByUserId: res.locals.user.id, sortOrder: (last?.sortOrder ?? 0) + 1 + i,
        })));
      }
      const [decided] = await tx.update(approvals).set({
        status: approved ? (input.subtasks ? "edited_approved" : "approved") : "rejected",
        editedPayload: approved && input.subtasks ? { subtasks: input.subtasks } : null,
        decisionNote: input.note || null,
        decidedBy: res.locals.user.id,
        decidedAt: new Date(),
      }).where(own).returning();
      // A comment, so that the employee reads it on the next run.
      if (input.note) await tx.insert(taskComments).values({ organizationId: orgId, taskId: approval.taskId, authorUserId: res.locals.user.id, bodyMd: input.note });
      // The answer itself still needs a review. If a person moved the card meanwhile, their choice stays.
      await tx.update(tasks).set({ status: "needs_review" })
        .where(and(eq(tasks.id, approval.taskId), eq(tasks.organizationId, orgId), eq(tasks.status, "waiting_approval")));
      return () => res.json(decided);
    }).then((respond) => respond());
  });

  return router;
}
