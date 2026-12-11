// The signed-in person: addresses and who may call them.
import { Router } from "express";
import { type Db } from "../utils/db.js";
import type { Platform } from "../services/platform.service.js";
import { meController } from "../controllers/me.controller.js";

export function meRoutes(db: Db, platform: Platform) {
  const router = Router();
  const controller = meController(db, platform);

  router.get("/me", controller.getMe);

  return router;
}
