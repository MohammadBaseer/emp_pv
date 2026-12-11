// Github app: addresses and who may call them.
import { Router } from "express";
import { type AppProvider } from "../services/github-setup.service.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { createState } from "../utils/state.js";
import { githubAppController } from "../controllers/github-app.controller.js";

export function githubAppRoutes(db: Db, appProvider: AppProvider, state: ReturnType<typeof createState> | undefined, urls: { callback: string; web: string }) {
  const router = Router();
  const controller = githubAppController(db, appProvider, state, urls);

  const path = "/orgs/:orgId/projects/:projectId/github";
  router.post(`${path}/authorize`, requireRole(db, "admin"), controller.authorize);
  // GitHub sends the browser back here, after signing in and after installing.
  router.get("/github/callback", controller.signInCallback);
  router.get(`${path}/available`, requireRole(db, "admin"), controller.listAvailableRepositories);
  // The repositories the project uses, each with a branch. One of them is the main repository.
  router.put(`${path}/repositories`, requireRole(db, "admin"), controller.chooseRepositories);
  router.get(`${path}/repositories/:repositoryId/branches`, requireRole(db, "admin"), controller.listBranches);

  return router;
}
