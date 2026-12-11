// Invitations: addresses and who may call them.
import { Router } from "express";
import { requirePlatformAdmin as platformAdminOnly } from "../middleware/platform-admin.js";
import { type Db } from "../utils/db.js";
import { requireRole } from "../middleware/require-role.js";
import { invitationController } from "../controllers/invitations.controller.js";
import { InvitationOptions } from "../services/invitations.service.js";

/** Signed-in routes: organization invitations and members, and platform administration. */
export function invitationRoutes(db: Db, { webOrigin, platform, mailer }: InvitationOptions) {
  const router = Router();
  // ---- Platform administration: hidden (404) from everyone else ----
  const requirePlatformAdmin = platformAdminOnly(platform);
  const controller = invitationController(db, { webOrigin, mailer });

  router.get("/orgs/:orgId/members", requireRole(db, "viewer"), controller.listMembers);
  router.get("/orgs/:orgId/invitations", requireRole(db, "admin"), controller.listInvitations);
  router.post("/orgs/:orgId/invitations", requireRole(db, "admin"), controller.createInvitation);
  router.delete("/orgs/:orgId/invitations/:id", requireRole(db, "admin"), controller.revokeInvitation);
  router.get("/admin/organizations", requirePlatformAdmin, controller.listOrganizations);
  router.post("/admin/organizations/:orgId/invitations/:id/resend", requirePlatformAdmin, controller.resendOwnerInvitation);
  router.delete("/admin/organizations/:orgId/invitations/:id", requirePlatformAdmin, controller.revokeOwnerInvitation);
  router.post("/admin/organizations", requirePlatformAdmin, controller.createOrganization);
  router.get("/admin/invitations", requirePlatformAdmin, controller.listSignups);
  router.post("/admin/invitations", requirePlatformAdmin, controller.createSignup);
  /** A new link and another week, for a pending or expired invitation. The old link stops working. */
  router.post("/admin/invitations/:id/resend", requirePlatformAdmin, controller.resendSignup);
  router.delete("/admin/invitations/:id", requirePlatformAdmin, controller.revokeSignup);

  return router;
}
