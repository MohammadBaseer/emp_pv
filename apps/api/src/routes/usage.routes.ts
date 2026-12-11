// Usage: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { usageController } from "../controllers/usage.controller.js";

export function usageRoutes(db: Db, dailyRunLimit: number) {
  const router = Router();
  const controller = usageController(db, dailyRunLimit);

  router.get("/orgs/:orgId/projects/:projectId/usage", requireRole(db, "viewer"), controller.getUsage);

  return router;
}
