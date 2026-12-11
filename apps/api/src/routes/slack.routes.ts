// Slack: addresses and who may call them.
import { Router } from "express";
import { type Vault } from "../utils/vault.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { oauthRoutes } from "./oauth.routes.js";
import { type createState } from "../utils/state.js";
import { slackController } from "../controllers/slack.controller.js";
import { Slack } from "../integrations/slack.js";

export function slackRoutes(db: Db, vault: Vault | undefined, slack: Slack, state: ReturnType<typeof createState> | undefined, webOrigin: string) {
  const router = Router();
  const controller = slackController(db, vault, slack, state);

  const path = "/orgs/:orgId/projects/:projectId/slack";
  oauthRoutes(router, db, slack.oauth, { vault, state, urls: { web: webOrigin, api: webOrigin }, connect: async (orgId, projectId, user, token) => void (await controller.connectWith(orgId, projectId, user, token)) });
  // Everyone in the project sees what is connected, never the token.
  router.get(path, requireRole(db, "viewer"), controller.getSlack);
  // Connects, or replaces the token of an existing connection (the chosen channels stay).
  router.put(`${path}/token`, requireRole(db, "admin"), controller.saveToken);
  // The channels the app can see, to choose from. Admins only, because it reaches out to Slack.
  router.get(`${path}/available-channels`, requireRole(db, "admin"), controller.listAvailableChannels);
  // The chosen channels are checked against what Slack lists now, so a name cannot be made up.
  router.put(`${path}/channels`, requireRole(db, "admin"), controller.chooseChannels);
  // Asks Slack whether the token still works.
  router.post(`${path}/check`, requireRole(db, "admin"), controller.checkConnection);
  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), controller.setEmployeeAccess);
  // Forgets the token, the channels and every employee's access.
  router.delete(path, requireRole(db, "admin"), controller.disconnect);

  return router;
}
