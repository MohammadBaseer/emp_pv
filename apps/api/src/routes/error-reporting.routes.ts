// Error reporting: addresses and who may call them.
import { Router } from "express";
import { type ErrorReporter } from "../services/error-reporter.service.js";
import { type Vault } from "../utils/vault.js";
import { type Db } from "../utils/db.js";
import { type Platform } from "../services/platform.service.js";
import { errorReportingController } from "../controllers/error-reporting.controller.js";

export function errorReportingRoutes(db: Db, vault: Vault | undefined, platform: Platform, reporter: ErrorReporter) {
  const router = Router();
  const controller = errorReportingController(db, vault, platform, reporter);

  // The page sends what went wrong in it. It is cleaned and counted like every other error.
  router.post("/client-errors", controller.reportClientError);
  router.get("/admin/error-reporting", controller.getErrorReporting);
  router.put("/admin/error-reporting", controller.saveErrorReporting);
  // Sends a made-up error, so the admin can see that it arrives.
  router.post("/admin/error-reporting/test", controller.testErrorReporting);
  router.delete("/admin/error-reporting", controller.removeErrorReporting);

  return router;
}
