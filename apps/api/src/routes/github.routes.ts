// Github: addresses and who may call them.
import { Router } from "express";
import { type AppProvider } from "../services/github-setup.service.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { githubController } from "../controllers/github.controller.js";

export function githubRoutes(db: Db, appProvider: AppProvider) {
  const router = Router();
  const controller = githubController(db, appProvider);

  const path = "/orgs/:orgId/projects/:projectId/github";
  // Everyone in the project sees what is connected; only admins change it.
  router.get(path, requireRole(db, "viewer"), controller.getGitHub);
  // Asks GitHub whether every selected repository is still allowed.
  router.post(`${path}/check`, requireRole(db, "admin"), controller.checkConnection);
  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), controller.setEmployeeAccess);
  router.delete(path, requireRole(db, "admin"), controller.disconnect);

  return router;
}
