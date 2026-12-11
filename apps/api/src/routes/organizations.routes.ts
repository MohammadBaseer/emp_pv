// Organizations: addresses and who may call them.
import { Router } from "express";
import { type Db } from "../utils/db.js";
import { requireRole } from "../middleware/require-role.js";
import { organizationController } from "../controllers/organizations.controller.js";

export function organizationRoutes(db: Db) {
  const router = Router();
  const controller = organizationController(db);

  router.post("/orgs", controller.createOrganization);
  router.get("/orgs/:orgId", requireRole(db, "viewer"), controller.getOrganization);
  router.get("/orgs/:orgId/projects", requireRole(db, "viewer"), controller.listProjects);
  router.post("/orgs/:orgId/projects", requireRole(db, "admin"), controller.createProject);
  // Rename, archive or restore. The key stays, because task numbers are shown with it.
  router.patch("/orgs/:orgId/projects/:projectId", requireRole(db, "admin"), controller.updateProject);
  // The kill switch: stops every AI employee of one project until it is turned off again.
  router.post("/orgs/:orgId/projects/:projectId/kill-switch", requireRole(db, "admin"), controller.setKillSwitch);

  return router;
}
