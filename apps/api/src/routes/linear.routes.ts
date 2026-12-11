// Linear: addresses and who may call them.
import { Router } from "express";
import { type Vault } from "../utils/vault.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { oauthRoutes } from "./oauth.routes.js";
import { type createState } from "../utils/state.js";
import { linearController } from "../controllers/linear.controller.js";
import { Linear } from "../integrations/linear.js";

export function linearRoutes(db: Db, vault: Vault | undefined, linear: Linear, state: ReturnType<typeof createState> | undefined, webOrigin: string) {
  const router = Router();
  const controller = linearController(db, vault, linear, state);

  const path = "/orgs/:orgId/projects/:projectId/linear";
  oauthRoutes(router, db, linear.oauth, { vault, state, urls: { web: webOrigin, api: webOrigin }, connect: async (orgId, projectId, user, key) => void (await controller.connectWith(orgId, projectId, user, key)) });
  // Everyone in the project sees what is connected, never the key.
  router.get(path, requireRole(db, "viewer"), controller.getLinear);
  // Connects, or replaces the key of an existing connection (the chosen teams stay).
  router.put(`${path}/key`, requireRole(db, "admin"), controller.saveKey);
  // The teams the key can see, to choose from. Admins only, because it reaches out to Linear.
  router.get(`${path}/available-teams`, requireRole(db, "admin"), controller.listAvailableTeams);
  // The chosen teams are checked against what Linear lists now, so a team cannot be made up.
  router.put(`${path}/teams`, requireRole(db, "admin"), controller.chooseTeams);
  // Asks Linear whether the key still works.
  router.post(`${path}/check`, requireRole(db, "admin"), controller.checkConnection);
  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), controller.setEmployeeAccess);
  // Forgets the key, the teams and every employee's access.
  router.delete(path, requireRole(db, "admin"), controller.disconnect);

  return router;
}
