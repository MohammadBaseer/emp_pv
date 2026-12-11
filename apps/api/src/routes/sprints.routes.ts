// Sprints: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { sprintController } from "../controllers/sprints.controller.js";

export function sprintRoutes(db: Db) {
  const router = Router();
  const controller = sprintController(db);

  const list = "/orgs/:orgId/projects/:projectId/sprints";
  router.get(list, requireRole(db, "viewer"), controller.listSprints);
  router.post(list, requireRole(db, "member"), controller.createSprint);
  // Its tasks stay; they are just no longer planned into a sprint.
  router.delete("/orgs/:orgId/sprints/:sprintId", requireRole(db, "member"), controller.deleteSprint);

  return router;
}
