// Chat: addresses and who may call them.
import { Router } from "express";
import { type Embedder } from "../config/embeddings.js";
import { type Llm } from "../config/llm.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { chatController } from "../controllers/chat.controller.js";

export function chatRoutes(db: Db, llm: Llm | undefined, dailyRunLimit: number, embedder?: Embedder) {
  const router = Router();
  const controller = chatController(db, llm, dailyRunLimit, embedder);

  router.get("/orgs/:orgId/employees/:id/chat", requireRole(db, "viewer"), controller.getChat);
  router.post("/orgs/:orgId/employees/:id/chat", requireRole(db, "member"), controller.sendMessage);
  // Clears the person's own chat; what it cost stays recorded.
  router.delete("/orgs/:orgId/employees/:id/chat", requireRole(db, "member"), controller.clearChat);
  // Archives the person's current conversation: it leaves the chat and is kept, readable, in the archive. The next message starts afresh.
  router.post("/orgs/:orgId/employees/:id/chat/archive", requireRole(db, "member"), controller.archiveChat);
  // The person's archived conversations with this employee, newest first.
  router.get("/orgs/:orgId/employees/:id/chat/archive", requireRole(db, "viewer"), controller.getArchive);
  // Deletes the person's archived conversations with this employee for good.
  router.delete("/orgs/:orgId/employees/:id/chat/archive", requireRole(db, "member"), controller.deleteArchive);

  return router;
}
