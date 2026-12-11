// Refine: addresses and who may call them.
import { Router } from "express";
import { type Llm } from "../config/llm.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { refineController } from "../controllers/refine.controller.js";

export function refineRoutes(db: Db, llm: Llm | undefined) {
  const router = Router();
  const controller = refineController(db, llm);

  router.post("/orgs/:orgId/projects/:projectId/job-descriptions/refine", requireRole(db, "member"), controller.refineText);

  return router;
}
