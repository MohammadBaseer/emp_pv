// Platform: addresses and who may call them.
import { Router } from "express";
import { requirePlatformRole } from "../middleware/platform-admin.js";
import { type Db } from "../utils/db.js";
import { platformController } from "../controllers/platform.controller.js";
import { Platform } from "../services/platform.service.js";

export function platformRoutes(db: Db, platform: Platform) {
  const router = Router();
  const only = requirePlatformRole(platform);
  const controller = platformController(db, platform);

  router.get("/admin/platform-admins", only("admin"), controller.listAdmins);
  // Adds a platform admin, or changes their role. They need an account first.
  router.post("/admin/platform-admins", only("super_admin"), controller.grantAdmin);
  router.delete("/admin/platform-admins/:userId", only("super_admin"), controller.removeAdmin);
  // Newest first; `before` takes the createdAt of the last entry for the next page.
  router.get("/admin/audit-log", only("admin"), controller.getAdminLog);

  return router;
}
