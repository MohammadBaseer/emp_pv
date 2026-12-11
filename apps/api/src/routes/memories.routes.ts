// Memories: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { memoryController } from "../controllers/memories.controller.js";

export function memoryRoutes(db: Db) {
  const router = Router();
  const controller = memoryController(db);

  router.get("/orgs/:orgId/employees/:id/memories", requireRole(db, "viewer"), controller.listMemories);
  router.post("/orgs/:orgId/employees/:id/memories", requireRole(db, "member"), controller.addMemory);
  router.patch("/orgs/:orgId/memories/:memoryId", requireRole(db, "member"), controller.updateMemory);
  router.delete("/orgs/:orgId/memories/:memoryId", requireRole(db, "member"), controller.deleteMemory);

  return router;
}
