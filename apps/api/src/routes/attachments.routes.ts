// Attachments: addresses and who may call them.
import express from "express";
import { Router } from "express";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { attachmentController } from "../controllers/attachments.controller.js";
import { MAX_FILE_BYTES } from "../services/attachments.service.js";

export function attachmentRoutes(db: Db) {
  const router = Router();
  const controller = attachmentController(db);

  const list = "/orgs/:orgId/tasks/:taskId/attachments";
  const one = "/orgs/:orgId/attachments/:attachmentId";
  router.get(list, requireRole(db, "viewer"), controller.listAttachments);
  // The file is the whole body, sent as bytes; its name is in the address.
  router.post(list, requireRole(db, "member"), express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES }), controller.uploadAttachment);
  router.get(one, requireRole(db, "viewer"), controller.downloadAttachment);
  router.delete(one, requireRole(db, "member"), controller.deleteAttachment);

  return router;
}
