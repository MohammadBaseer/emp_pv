// Evals: addresses and who may call them.
import { Router } from "express";
import { requirePlatformRole } from "../middleware/platform-admin.js";
import { type EvalRunner } from "../evals/harness.js";
import { type Llm } from "../config/llm.js";
import { type Db } from "../utils/db.js";
import { type Platform } from "../services/platform.service.js";
import { evalController } from "../controllers/evals.controller.js";

export function evalRoutes(db: Db, platform: Platform, llm: Llm | undefined, runner: EvalRunner | undefined) {
  const router = Router();
  const only = requirePlatformRole(platform);
  const controller = evalController(db, llm, runner);

  router.get("/admin/evals", only("admin"), controller.listEvalRuns);
  router.post("/admin/evals", only("super_admin"), controller.startEvalRun);

  return router;
}
