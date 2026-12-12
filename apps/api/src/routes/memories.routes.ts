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
  // Team notes are changed and deleted by their id, like any other note.
  router.get("/orgs/:orgId/projects/:projectId/team-memories", requireRole(db, "viewer"), controller.listTeam);
  router.post("/orgs/:orgId/projects/:projectId/team-memories", requireRole(db, "member"), controller.addTeam);
  router.get("/orgs/:orgId/employees/:id/memory-suggestions", requireRole(db, "viewer"), controller.listSuggestions);
  router.post("/orgs/:orgId/memory-suggestions/:suggestionId/accept", requireRole(db, "member"), controller.acceptSuggestion);
  router.post("/orgs/:orgId/memory-suggestions/:suggestionId/dismiss", requireRole(db, "member"), controller.dismissSuggestion);
  router.patch("/orgs/:orgId/memories/:memoryId", requireRole(db, "member"), controller.updateMemory);
  router.delete("/orgs/:orgId/memories/:memoryId", requireRole(db, "member"), controller.deleteMemory);

  return router;
}
