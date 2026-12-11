// Feedback: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { feedbackController } from "../controllers/feedback.controller.js";

export function feedbackRoutes(db: Db) {
  const router = Router();
  const controller = feedbackController(db);

  const list = "/orgs/:orgId/projects/:projectId/feedback";
  router.get(list, requireRole(db, "viewer"), controller.listFeedback);
  router.post(list, requireRole(db, "member"), controller.addFeedback);
  // Makes a task in the backlog from the item, once.
  router.post("/orgs/:orgId/feedback/:feedbackId/convert", requireRole(db, "member"), controller.convertFeedback);
  router.post("/orgs/:orgId/feedback/:feedbackId/dismiss", requireRole(db, "member"), controller.dismissFeedback);

  return router;
}
