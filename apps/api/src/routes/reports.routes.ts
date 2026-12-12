// Reports: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { reportsController } from "../controllers/reports.controller.js";

export function reportsRoutes(db: Db, now?: () => Date) {
  const router = Router();
  const controller = reportsController(db, now);

  router.get("/orgs/:orgId/projects/:projectId/reports", requireRole(db, "viewer"), controller.list);
  router.get("/orgs/:orgId/reports/:reportId", requireRole(db, "viewer"), controller.get);
  router.post("/orgs/:orgId/projects/:projectId/reports", requireRole(db, "member"), controller.make);

  return router;
}
