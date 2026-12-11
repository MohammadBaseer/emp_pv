// Org dashboard: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { orgDashboardController } from "../controllers/org-dashboard.controller.js";

export function orgDashboardRoutes(db: Db, dailyRunLimit: number) {
  const router = Router();
  const controller = orgDashboardController(db, dailyRunLimit);

  router.get("/orgs/:orgId/overview", requireRole(db, "viewer"), controller.getOverview);
  // The web name (slug) stays, so that nothing pointing at it breaks.
  router.patch("/orgs/:orgId", requireRole(db, "admin"), controller.renameOrganization);
  // Newest first; `before` takes the createdAt of the last entry for the next page.
  router.get("/orgs/:orgId/audit-log", requireRole(db, "admin"), controller.getAuditLog);

  return router;
}
