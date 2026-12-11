// Models: addresses and who may call them.
import { Router } from "express";
import { type Llm } from "../config/llm.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { modelController } from "../controllers/models.controller.js";

export function modelRoutes(db: Db, llm?: Llm) {
  const router = Router();
  const controller = modelController(db, llm);

  router.get("/orgs/:orgId/projects/:projectId/model", requireRole(db, "viewer"), controller.getModel);
  // Admins only: the choice affects what the organization pays.
  router.put("/orgs/:orgId/projects/:projectId/model", requireRole(db, "admin"), controller.chooseModel);

  return router;
}
