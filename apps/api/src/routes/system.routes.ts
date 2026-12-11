// Public addresses: no session needed.
import { Router } from "express";
import type { SignupMode } from "../app.js";
import type { Auth } from "../config/auth.js";
import { systemController } from "../controllers/system.controller.js";

export function systemRoutes(auth: Auth | undefined, signupMode: SignupMode) {
  const router = Router();
  const controller = systemController(auth, signupMode);

  router.get("/health", controller.getHealth);
  // Public: lets the web app show or hide its sign-up page.
  router.get("/auth-config", controller.getAuthConfig);

  return router;
}
