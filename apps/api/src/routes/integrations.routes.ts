// Integrations: addresses and who may call them.
import { Router } from "express";
import { type Drive } from "../integrations/drive.js";
import { type Sheets } from "../integrations/sheets.js";
import { type Google } from "../integrations/google-api.js";
import { type Vault } from "../utils/vault.js";
import { type createState } from "../utils/state.js";
import { GOOGLE_SERVICES } from "../models/google-connections.model.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { integrationController } from "../controllers/integrations.controller.js";

export function integrationRoutes(db: Db, vault?: Vault, google?: Google, drive?: Drive, state?: ReturnType<typeof createState>, urls?: { callback: string; web: string }, sheets?: Sheets) {
  const router = Router();
  const controller = integrationController(db, vault, google, drive, state, urls, sheets);

  const base = "/orgs/:orgId/projects/:projectId/integrations";
  // Everyone in the project sees what is connected and who may do what. Never a credential.
  router.get(base, requireRole(db, "viewer"), controller.listIntegrations);
  // Sets what one employee may do with a connected service. The service must be connected first.
  router.put(`${base}/:provider/access/:employeeId`, requireRole(db, "admin"), controller.setAccess);
  // Takes the access away (back to off).
  router.delete(`${base}/:provider/access/:employeeId`, requireRole(db, "admin"), controller.removeAccess);
  for (const service of GOOGLE_SERVICES) {
    const handlers = controller.forService(service);
    // Where to send the admin to sign in with Google for this one service.
    router.post(`${base}/${service}/authorize`, requireRole(db, "admin"), handlers.authorize);
    // Asks Google whether the connection still works.
    router.post(`${base}/${service}/check`, requireRole(db, "admin"), handlers.checkConnection);
    // Forgets this service's account and takes every employee's access to it.
    router.delete(`${base}/${service}`, requireRole(db, "admin"), handlers.disconnect);
  }
  // Google sends the browser back to one address for every service; the signed state says which one this is.
  router.get("/google/callback", controller.googleCallback);

  return router;
}
