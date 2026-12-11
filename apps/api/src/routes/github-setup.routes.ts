// Github setup: addresses and who may call them.
import { Router } from "express";
import { type createState } from "../utils/state.js";
import { type Vault } from "../utils/vault.js";
import { type Db } from "../utils/db.js";
import { type Platform } from "../services/platform.service.js";
import { githubSetupController } from "../controllers/github-setup.controller.js";
import { AppProvider } from "../services/github-setup.service.js";

export function githubSetupRoutes(db: Db, options: {
  provider: AppProvider; vault?: Vault; state?: ReturnType<typeof createState>; fetcher?: typeof fetch; web: string; platform: Platform;
}) {
  const router = Router();
  const controller = githubSetupController(db, options);

  // Returns the form the browser submits to GitHub.
  router.post("/admin/github-app", controller.startAppSetup);
  // GitHub sends the browser back here with a code that is exchanged once for the app's keys.
  router.get("/github/app-created", controller.appCreated);
  // Forgets the app, for example after it was deleted on GitHub. It stops GitHub for everyone.
  router.delete("/admin/github-app", controller.removeApp);

  return router;
}
