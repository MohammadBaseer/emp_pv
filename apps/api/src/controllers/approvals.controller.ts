// What an AI employee asks to do and a person decides. What each request means is in its tool (tools/).
// Nothing happens until someone approves; the model is not called again afterwards.
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Response, type Request } from "express";
import { z } from "zod";
import { DEFAULT_APPROVAL_TIMING, expiresAt, type ApprovalTiming } from "../config/approval-timing.js";
import { sendError } from "../utils/http.js";
import { newRecipientFinder } from "../services/new-recipients.service.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { type ToolRegistry } from "../tools/registry.js";
import { ActionError, type ExternalAction } from "../tools/types.js";
import { findProject, selectApprovals, lockApproval, findProjectArchived, findEmployeeStatus, saveDecision, insertComment, reopenApproval, saveResultUrl } from "../models/approvals.model.js";
import { releaseTask } from "../services/approvals.service.js";
import type { Learner } from "../services/corrections.service.js";

const { approvals } = schema;

const listQuery = z.object({ status: z.enum(schema.approvalStatus.enumValues).optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function approvalController(db: Db, registry: ToolRegistry, timing: ApprovalTiming = DEFAULT_APPROVAL_TIMING, learn?: Learner) {
  const decision = z.strictObject({
    decision: z.enum(["approve", "reject"]),
    note: z.string().trim().max(10_000).optional(),
    // Each tool's field replaces what was proposed.
    ...Object.fromEntries(registry.all.flatMap((tool) => (tool.edit ? [[tool.edit.field, tool.edit.schema.optional()]] : []))),
  });

  const listApprovals = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const query = parse(res, listQuery, req.query);
    if (!query) return;
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          const [project] = await findProject(tx, orgId, projectId);
          if (!project) return null;
          const rows = await selectApprovals(tx, orgId, projectId, query);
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
  };

  const decideApproval = async (req: Request, res: Response) => {
    const { orgId, approvalId } = req.params as { orgId: string; approvalId: string };
    const input = parse(res, decision, req.body);
    if (!input) return;
    if (!isId(approvalId)) return notFound(res, "Approval");
    await withOrg(db, orgId, async (tx) => {
      const own = and(eq(approvals.id, approvalId), eq(approvals.organizationId, orgId));
      // The row lock stops two people from approving the same request twice.
      const [approval] = await lockApproval(tx, own);
      if (!approval) return () => notFound(res, "Approval");
      if (approval.status !== "pending") return () => sendError(res, 409, "conflict", "This request has already been decided");

      const body = input as Record<string, unknown> & typeof input;
      const approved = body.decision === "approve";
      const [project] = await findProjectArchived(tx, orgId, approval.projectId);
      // Rejecting changes nothing, so it stays possible.
      if (approved && project?.archivedAt) return () => sendError(res, 409, "conflict", "This project is archived. Restore it first.");
      const [employee] = await findEmployeeStatus(tx, orgId, approval.employeeId);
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
      const [decided] = await saveDecision(tx, own, approved, edit, body.note || null, res.locals.user.id);
      // A comment, so that the employee reads it on the next run.
      if (body.note) await insertComment(tx, orgId, approval.taskId, res.locals.user.id, body.note);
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
          await withOrg(db, orgId, (tx) => reopenApproval(tx, own));
          return sendError(res, 502, `${service}_failed`, error.message);
        }
        const [saved] = await withOrg(db, orgId, async (tx) => {
          const rows = await saveResultUrl(tx, own, url);
          await releaseTask(tx, orgId, approval.taskId);
          return rows;
        });
        res.json(saved);
      };
    }).then((respond) => respond()).then(() => {
      // A correction (an edit, or a rejection with a reason) may hold a lasting preference: ask for it after the person has their answer.
      if (learn && res.statusCode < 300) return learn(orgId, approvalId);
    });
  };

  return { listApprovals, decideApproval };
}
