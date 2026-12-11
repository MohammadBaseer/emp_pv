// Notion: addresses and who may call them.
import { Router } from "express";
import { type Vault } from "../utils/vault.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { oauthRoutes } from "./oauth.routes.js";
import { type createState } from "../utils/state.js";
import { notionController } from "../controllers/notion.controller.js";
import { Notion } from "../integrations/notion.js";

export function notionRoutes(db: Db, vault: Vault | undefined, notion: Notion, state: ReturnType<typeof createState> | undefined, webOrigin: string) {
  const router = Router();
  const controller = notionController(db, vault, notion, state);

  const path = "/orgs/:orgId/projects/:projectId/notion";
  oauthRoutes(router, db, notion.oauth, { vault, state, urls: { web: webOrigin, api: webOrigin }, connect: async (orgId, projectId, user, token) => void (await controller.connectWith(orgId, projectId, user, token)) });
  // Everyone in the project sees what is connected, never the token.
  router.get(path, requireRole(db, "viewer"), controller.getNotion);
  // Connects, or replaces the token of an existing connection (the chosen items stay).
  router.put(`${path}/token`, requireRole(db, "admin"), controller.saveToken);
  // The pages and databases shared with the integration, to choose from. Admins only, because it reaches out to Notion.
  router.get(`${path}/available-items`, requireRole(db, "admin"), controller.listAvailableItems);
  // The chosen items are checked against what Notion lists now, so an id cannot be made up.
  router.put(`${path}/items`, requireRole(db, "admin"), controller.chooseItems);
  // Asks Notion whether the token still works.
  router.post(`${path}/check`, requireRole(db, "admin"), controller.checkConnection);
  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), controller.setEmployeeAccess);
  // Forgets the token, the items and every employee's access.
  router.delete(path, requireRole(db, "admin"), controller.disconnect);

  return router;
}
