// Public invitations: addresses and who may call them.
import { Router } from "express";
import { type Db } from "../utils/db.js";
import { InvitationOptions } from "../services/invitations.service.js";
import { publicInvitationController } from "../controllers/public-invitations.controller.js";

/** Public routes: anyone holding an invitation link can look at it and accept it. */
export function publicInvitationRoutes(db: Db, { auth }: Pick<InvitationOptions, "auth">) {
  const router = Router();
  const controller = publicInvitationController(db, { auth });

  router.get("/invitations/:token", controller.viewInvitation);
  router.post("/invitations/:token/accept", controller.acceptInvitation);

  return router;
}
