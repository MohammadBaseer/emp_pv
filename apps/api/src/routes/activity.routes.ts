// Activity: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { activityController } from "../controllers/activity.controller.js";

export function activityRoutes(db: Db) {
  const router = Router();
  const controller = activityController(db);

  router.get("/orgs/:orgId/projects/:projectId/activity", requireRole(db, "viewer"), controller.getActivity);

  return router;
}
