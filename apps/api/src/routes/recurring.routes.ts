// Recurring: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { recurringController } from "../controllers/recurring.controller.js";

export function recurringRoutes(db: Db) {
  const router = Router();
  const controller = recurringController(db);

  router.get("/orgs/:orgId/projects/:projectId/recurring-tasks", requireRole(db, "viewer"), controller.listRules);
  router.post("/orgs/:orgId/projects/:projectId/recurring-tasks", requireRole(db, "member"), controller.createRule);
  router.patch("/orgs/:orgId/recurring-tasks/:ruleId", requireRole(db, "member"), controller.updateRule);
  router.delete("/orgs/:orgId/recurring-tasks/:ruleId", requireRole(db, "member"), controller.deleteRule);

  return router;
}
