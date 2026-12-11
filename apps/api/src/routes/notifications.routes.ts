// Notifications: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { notificationController } from "../controllers/notifications.controller.js";

export function notificationRoutes(db: Db, emailSetUp: boolean) {
  const router = Router();
  const controller = notificationController(db, emailSetUp);

  const path = "/orgs/:orgId/me/notifications";
  router.get(path, requireRole(db, "viewer"), controller.getNotificationChoice);
  router.put(path, requireRole(db, "viewer"), controller.setNotificationChoice);

  return router;
}
