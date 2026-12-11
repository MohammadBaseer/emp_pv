// Runs: addresses and who may call them.
import { Router } from "express";
import { type Llm } from "../config/llm.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { type Embedder } from "../config/embeddings.js";
import { type ToolRegistry } from "../tools/registry.js";
import { type Worker } from "../jobs/worker.js";
import { runController } from "../controllers/runs.controller.js";

export function runRoutes(db: Db, registry: ToolRegistry, llm: Llm | undefined, dailyRunLimit: number, worker?: Worker, embedder?: Embedder) {
  const router = Router();
  const controller = runController(db, registry, llm, dailyRunLimit, worker, embedder);

  // What is being worked on right now; the web app polls this.
  router.get("/orgs/:orgId/projects/:projectId/active-runs", requireRole(db, "viewer"), controller.listActiveRuns);
  router.get("/orgs/:orgId/tasks/:taskId/runs", requireRole(db, "viewer"), controller.listRuns);
  router.post("/orgs/:orgId/tasks/:taskId/runs", requireRole(db, "member"), controller.startTaskRun);
  // Stops a waiting or working run. An answer that arrives afterwards is thrown away.
  router.post("/orgs/:orgId/runs/:runId/cancel", requireRole(db, "member"), controller.cancelRun);
  // Accepting finishes the task; asking for changes puts it back with the note as a comment.
  router.post("/orgs/:orgId/tasks/:taskId/review", requireRole(db, "member"), controller.reviewTask);

  return router;
}
