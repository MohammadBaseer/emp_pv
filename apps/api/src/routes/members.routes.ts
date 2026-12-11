// Members: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { memberController } from "../controllers/members.controller.js";

export function memberRoutes(db: Db) {
  const router = Router();
  const controller = memberController(db);

  router.patch("/orgs/:orgId/members/:userId", requireRole(db, "admin"), controller.changeRole);
  // Any member may call this to leave; removing someone else needs an admin, checked in `change`.
  router.delete("/orgs/:orgId/members/:userId", requireRole(db, "viewer"), controller.removeMember);

  return router;
}
