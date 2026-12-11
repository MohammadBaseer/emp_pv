// What an AI employee asks to do and a person decides. What each request means is in its tool (tools/).
// Nothing happens until someone approves; the model is not called again afterwards.
import { schema, withOrg } from "@uswah/db";
import { and, desc, eq } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { DEFAULT_APPROVAL_TIMING, expiresAt, type ApprovalTiming } from "./config/approval-timing.js";
import { sendError } from "./utils/http.js";
import { newRecipientFinder } from "./services/new-recipients.service.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import type { ToolRegistry } from "./tools/registry.js";
import { ActionError, type ExternalAction, type Tx } from "./tools/types.js";

const { aiEmployees, approvals, projects, taskComments, tasks } = schema;

const listQuery = z.object({ status: z.enum(schema.approvalStatus.enumValues).optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

/** The task goes to review once nothing is waiting. If a person moved the card meanwhile, their choice stays. */
export async function releaseTask(tx: Tx, orgId: string, taskId: string) {
  const [waiting] = await tx.select({ id: approvals.id }).from(approvals).where(and(eq(approvals.taskId, taskId), eq(approvals.status, "pending")));
  if (!waiting) {
    await tx.update(tasks).set({ status: "needs_review" })
      .where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId), eq(tasks.status, "waiting_approval")));
  }
}

export function approvalRoutes(db: Db, registry: ToolRegistry, timing: ApprovalTiming = DEFAULT_APPROVAL_TIMING) {
  const router = Router();
  const decision = z.strictObject({
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().max(10_000).optional(),
    // Each tool's field replaces what was proposed.
    ...Object.fromEntries(registry.all.flatMap((tool) => (tool.edit ? [[tool.edit.field, tool.edit.schema.optional()]] : []))),
  });

  router.get("/orgs/:orgId/projects/:projectId/approvals", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          const [project] = await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
          if (!project) return null;
          const rows = await tx.select().from(approvals)
            .where(and(eq(approvals.organizationId, orgId), eq(approvals.projectId, projectId), query.status ? eq(approvals.status, query.status) : undefined))
            .orderBy(desc(approvals.createdAt)).limit(100);
          const waitingEmail = rows.some((row) => row.status === "pending" && row.payload.email);
          const newIn = waitingEmail ? await newRecipientFinder(tx, orgId) : undefined;
          // Everyone in the project sees a request; `canDecide` says whether this person may answer it.
          return rows.map((row) => ({
            ...row, newRecipients: row.status === "pending" ? newIn?.(row) ?? [] : [], canDecide: registry.mayDecide(row.action, res.locals.role),
            // Only while it waits; null when requests never expire.
            expiresAt: row.status === "pending" ? expiresAt(row.createdAt, timing) : null,
          }));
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

      const body = input as Record<string, unknown> & typeof input;
      const approved = body.decision === "approve";
      const [project] = await tx.select({ archivedAt: projects.archivedAt }).from(projects).where(eq(projects.id, approval.projectId));
      // Rejecting changes nothing, so it stays possible.
      if (approved && project?.archivedAt) return () => sendError(res, 409, "conflict", "This project is archived. Restore it first.");
      const [employee] = await tx.select({ status: aiEmployees.status }).from(aiEmployees).where(and(eq(aiEmployees.id, approval.employeeId), eq(aiEmployees.organizationId, orgId)));
      if (approved && employee?.status === "fired") return () => sendError(res, 409, "conflict", "This employee has been fired. Reject this request");
      const tool = registry.get(approval.action);
      if (!tool) return () => sendError(res, 409, "conflict", "This kind of request is no longer supported");
      if (registry.all.some((other) => other.edit && other.edit.field !== tool.edit?.field && body[other.edit.field] !== undefined)) {
        return () => sendError(res, 400, "validation_failed", "That edit does not fit this request");
      }
      if (!registry.mayDecide(approval.action, res.locals.role)) {
        return () => sendError(res, 403, "forbidden", "Only an admin or owner can decide this");
      }

      const change = tool.edit ? body[tool.edit.field] : undefined;
      const edit = approved && change !== undefined ? tool.edited(approval.payload, change) : null;
      let external: ExternalAction | undefined;
      if (approved) {
        const result = await tool.approve(tx, { approval, payload: edit ?? approval.payload, userId: res.locals.user.id });
        if (result && "status" in result) return () => sendError(res, result.status, result.code, result.message);
        external = result;
      }
      const [decided] = await tx.update(approvals).set({
        status: approved ? (edit ? "edited_approved" : "approved") : "rejected",
        editedPayload: edit,
        decisionNote: body.note || null,
        decidedBy: res.locals.user.id,
        decidedAt: new Date(),
      }).where(own).returning();
      // A comment, so that the employee reads it on the next run.
      if (body.note) await tx.insert(taskComments).values({ organizationId: orgId, taskId: approval.taskId, authorUserId: res.locals.user.id, bodyMd: body.note });
      if (!external) {
        await releaseTask(tx, orgId, approval.taskId);
        return () => res.json(decided);
      }
      // Outside work cannot be rolled back, so the decision is saved first and the call is made afterwards.
      const { service, unsureHint, run } = external;
      return async () => {
        let url: string;
        try {
          url = await run();
        } catch (error) {
          if (!(error instanceof ActionError)) throw error;
          if (error.unsure) {
            // Approving again could do it twice, so it stays decided.
            await withOrg(db, orgId, (tx) => releaseTask(tx, orgId, approval.taskId));
            return sendError(res, 502, `${service}_unsure`, `${error.message}. ${unsureHint}`);
          }
          await withOrg(db, orgId, (tx) => tx.update(approvals).set({ status: "pending", editedPayload: null, decidedBy: null, decidedAt: null, decisionNote: null }).where(own));
          return sendError(res, 502, `${service}_failed`, error.message);
        }
        const [saved] = await withOrg(db, orgId, async (tx) => {
          const rows = await tx.update(approvals).set({ resultUrl: url }).where(own).returning();
          await releaseTask(tx, orgId, approval.taskId);
          return rows;
        });
        res.json(saved);
      };
    }).then((respond) => respond());
  });

  return router;
}
