// Gitlab: addresses and who may call them.
import { Router } from "express";
import { type Vault } from "../utils/vault.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { gitlabController } from "../controllers/gitlab.controller.js";
import { GitLab } from "../integrations/gitlab.js";

export function gitlabRoutes(db: Db, vault: Vault | undefined, gitlab: GitLab) {
  const router = Router();
  const controller = gitlabController(db, vault, gitlab);

  const path = "/orgs/:orgId/projects/:projectId/gitlab";
  // Everyone in the project sees what is connected, never the token.
  router.get(path, requireRole(db, "viewer"), controller.getGitLab);
  // Connects, or replaces the token of an existing connection (the chosen projects stay).
  router.put(`${path}/token`, requireRole(db, "admin"), controller.saveToken);
  // The GitLab projects the token can see, to choose from. Admins only, because it reaches out to GitLab.
  router.get(`${path}/available-projects`, requireRole(db, "admin"), controller.listAvailableProjects);
  // The chosen projects are checked against what GitLab lists now, so one cannot be made up.
  router.put(`${path}/projects`, requireRole(db, "admin"), controller.chooseProjects);
  // Asks GitLab whether the token still works.
  router.post(`${path}/check`, requireRole(db, "admin"), controller.checkConnection);
  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), controller.setEmployeeAccess);
  // Forgets the token, the projects and every employee's access.
  router.delete(path, requireRole(db, "admin"), controller.disconnect);

  return router;
}
