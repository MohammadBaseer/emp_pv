// Job descriptions: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { jobDescriptionController } from "../controllers/job-descriptions.controller.js";
import { Status } from "../models/job-descriptions.model.js";

export function jobDescriptionRoutes(db: Db) {
  const router = Router();
  const controller = jobDescriptionController(db);

  router.get("/orgs/:orgId/projects/:projectId/job-descriptions", requireRole(db, "viewer"), controller.listJobDescriptions);
  router.post("/orgs/:orgId/projects/:projectId/job-descriptions", requireRole(db, "member"), controller.createJobDescription);
  router.get("/orgs/:orgId/job-descriptions/:id", requireRole(db, "viewer"), controller.getJobDescription);
  router.get("/orgs/:orgId/job-descriptions/:id/versions", requireRole(db, "viewer"), controller.listVersions);
  // Saves the open draft, or starts the next version if the latest one is already approved.
  router.post("/orgs/:orgId/job-descriptions/:id/versions", requireRole(db, "member"), controller.saveVersion);
  // draft → pending_approval → approved → superseded; rejecting returns a version to draft.
  const decisions: { action: string; role: "member" | "admin"; from: Status; to: Status }[] = [
    { action: "submit", role: "member", from: "draft", to: "pending_approval" },
    { action: "approve", role: "admin", from: "pending_approval", to: "approved" },
    { action: "reject", role: "admin", from: "pending_approval", to: "draft" },
  ];
  for (const { action, role, from, to } of decisions) {
    router.post(`/orgs/:orgId/job-description-versions/:versionId/${action}`, requireRole(db, role), controller.decide(action, from, to));
  }

  return router;
}
