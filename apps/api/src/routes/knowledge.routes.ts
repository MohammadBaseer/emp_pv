// Knowledge: addresses and who may call them.
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { type PageFetcher } from "../integrations/web-page.js";
import { knowledgeController } from "../controllers/knowledge.controller.js";

export function knowledgeRoutes(db: Db, readPage: PageFetcher) {
  const router = Router();
  const controller = knowledgeController(db, readPage);

  router.get("/orgs/:orgId/projects/:projectId/documents", requireRole(db, "viewer"), controller.listDocuments);
  // The search box: the best passage of each document that matches, best document first.
  router.get("/orgs/:orgId/projects/:projectId/documents/search", requireRole(db, "viewer"), controller.searchProjectDocuments);
  // Reads a page for the form; nothing is saved until the person saves the document.
  router.post("/orgs/:orgId/projects/:projectId/documents/from-url", requireRole(db, "member"), controller.readFromUrl);
  router.get("/orgs/:orgId/documents/:documentId", requireRole(db, "viewer"), controller.getDocument);
  router.post("/orgs/:orgId/projects/:projectId/documents", requireRole(db, "member"), controller.createDocument);
  router.patch("/orgs/:orgId/documents/:documentId", requireRole(db, "member"), controller.updateDocument);
  router.delete("/orgs/:orgId/documents/:documentId", requireRole(db, "member"), controller.deleteDocument);

  return router;
}
