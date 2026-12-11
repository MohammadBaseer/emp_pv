// Tasks: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { taskController } from "../controllers/tasks.controller.js";

export function taskRoutes(db: Db) {
  const router = Router();
  const controller = taskController(db);

  router.get("/orgs/:orgId/projects/:projectId/tasks", requireRole(db, "viewer"), controller.listTasks);
  router.post("/orgs/:orgId/projects/:projectId/tasks", requireRole(db, "member"), controller.createTask);
  router.get("/orgs/:orgId/tasks/:taskId", requireRole(db, "viewer"), controller.getTask);
  router.patch("/orgs/:orgId/tasks/:taskId", requireRole(db, "member"), controller.updateTask);
  router.delete("/orgs/:orgId/tasks/:taskId", requireRole(db, "member"), controller.deleteTask);
  // Puts the task in a column, before `beforeId` or else at the end.
  router.post("/orgs/:orgId/tasks/:taskId/move", requireRole(db, "member"), controller.moveTask);
  router.get("/orgs/:orgId/tasks/:taskId/comments", requireRole(db, "viewer"), controller.listComments);
  router.post("/orgs/:orgId/tasks/:taskId/comments", requireRole(db, "member"), controller.addComment);

  return router;
}
