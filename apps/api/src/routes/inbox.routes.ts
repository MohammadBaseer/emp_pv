// Inbox: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { inboxController } from "../controllers/inbox.controller.js";

export function inboxRoutes(db: Db) {
  const router = Router();
  const controller = inboxController(db);

  router.get("/orgs/:orgId/me/inbox", requireRole(db, "viewer"), controller.getInbox);
  // Marks some, or without `ids` all, of the person's own items as read.
  router.post("/orgs/:orgId/me/inbox/read", requireRole(db, "viewer"), controller.markInboxRead);

  return router;
}
