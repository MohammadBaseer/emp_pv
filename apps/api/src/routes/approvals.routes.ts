// Approvals: addresses and who may call them.
import { Router } from "express";
import { DEFAULT_APPROVAL_TIMING, type ApprovalTiming } from "../config/approval-timing.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { type ToolRegistry } from "../tools/registry.js";
import { approvalController } from "../controllers/approvals.controller.js";

export function approvalRoutes(db: Db, registry: ToolRegistry, timing: ApprovalTiming = DEFAULT_APPROVAL_TIMING) {
  const router = Router();
  const controller = approvalController(db, registry, timing);

  router.get("/orgs/:orgId/projects/:projectId/approvals", requireRole(db, "viewer"), controller.listApprovals);
  router.post("/orgs/:orgId/approvals/:approvalId/decide", requireRole(db, "member"), controller.decideApproval);

  return router;
}
