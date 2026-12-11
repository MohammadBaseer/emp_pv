// Oauth apps: addresses and who may call them.
import { Router } from "express";
import { type Vault } from "../utils/vault.js";
import { type Db } from "../utils/db.js";
import { type Platform } from "../services/platform.service.js";
import { oauthAppController } from "../controllers/oauth-apps.controller.js";
import { OAuthApps } from "../config/oauth-apps.js";

export function oauthAppRoutes(db: Db, vault: Vault | undefined, platform: Platform, apps: OAuthApps, webOrigin: string, onGoogleChanged?: () => Promise<void>) {
  const router = Router();
  const controller = oauthAppController(db, vault, platform, webOrigin, onGoogleChanged);

  // Every platform admin sees which apps are set up (the id, never the secret) and the address to register.
  router.get("/admin/oauth-apps", controller.listApps);
  router.put("/admin/oauth-apps/:service", controller.saveApp);
  // Forgets the app. Nobody can sign in through it until it is entered again; saved connections keep working
  // until their tokens expire (Gmail needs the app's secret to renew its access).
  router.delete("/admin/oauth-apps/:service", controller.removeApp);

  return router;
}
