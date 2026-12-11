// Suspension: addresses and who may call them.
import { Router } from "express";
import { requirePlatformAdmin } from "../middleware/platform-admin.js";
import { type Db } from "../utils/db.js";
import { type Platform } from "../services/platform.service.js";
import { suspensionController } from "../controllers/suspension.controller.js";

export function suspensionRoutes(db: Db, platform: Platform) {
  const router = Router();
  const only = requirePlatformAdmin(platform);
  const controller = suspensionController(db, platform);

  router.get("/admin/users", only, controller.listUsers);
  router.post("/admin/users/:id/disable", only, controller.setDisabled(true));
  router.post("/admin/users/:id/enable", only, controller.setDisabled(false));
  router.post("/admin/organizations/:id/suspend", only, controller.setSuspended(true));
  router.post("/admin/organizations/:id/reactivate", only, controller.setSuspended(false));

  return router;
}
