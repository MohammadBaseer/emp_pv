// Platform dashboard: addresses and who may call them.
import { Router } from "express";
import { requirePlatformAdmin } from "../middleware/platform-admin.js";
import { type Db } from "../utils/db.js";
import { type Platform } from "../services/platform.service.js";
import { platformDashboardController, ServerSettings } from "../controllers/platform-dashboard.controller.js";

export function platformDashboardRoutes(db: Db, platform: Platform, settings: ServerSettings) {
  const router = Router();
  const only = requirePlatformAdmin(platform);
  const controller = platformDashboardController(db, platform, settings);

  router.get("/admin/overview", only, controller.getOverview);
  router.get("/admin/organizations/:id", only, controller.getOrganization);
  router.get("/admin/projects", only, controller.listProjects);
  // Invitations into an existing organization. Invitations to start one are at /admin/invitations.
  router.get("/admin/member-invitations", only, controller.listMemberInvitations);
  router.get("/admin/settings", only, controller.getSettings);

  return router;
}
