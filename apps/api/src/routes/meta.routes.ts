// Meta: addresses and who may call them.
import { Router } from "express";
import { type Vault } from "../utils/vault.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { metaController } from "../controllers/meta.controller.js";
import { Meta } from "../integrations/meta.js";

export function metaRoutes(db: Db, vault: Vault | undefined, meta: Meta) {
  const router = Router();
  const controller = metaController(db, vault, meta);

  for (const service of ["facebook", "instagram"] as const) {
    const handlers = controller.forService(service);
    const path = `/orgs/:orgId/projects/:projectId/${service}`;
    // Everyone in the project sees what is connected, never the token.
    router.get(path, requireRole(db, "viewer"), handlers.getConnection);
    // Connects, or replaces the token of an existing connection.
    router.put(`${path}/token`, requireRole(db, "admin"), handlers.saveToken);
    // Asks Meta whether the token still works.
    router.post(`${path}/check`, requireRole(db, "admin"), handlers.checkConnection);
    router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), handlers.setEmployeeAccess);
    // Forgets the token and every employee's access.
    router.delete(path, requireRole(db, "admin"), handlers.disconnect);
  }

  return router;
}
