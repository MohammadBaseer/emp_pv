// Setting up error reporting (platform admins), and errors from the browser (any signed-in person).
import { type Request, type Response } from "express";
import { z } from "zod";
import { parseDsn, sealedForSentry, type ErrorReporter } from "../services/error-reporter.service.js";
import { type Vault } from "../utils/vault.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { record, type Platform } from "../services/platform.service.js";
import { selectSentryHost, upsertSentry, deleteSentry } from "../models/error-reporting.model.js";

const dsnBody = z.strictObject({ dsn: z.string().trim().min(1).max(500) });

const browserError = z.strictObject({
  name: z.string().max(100),
  message: z.string().max(2_000),
  stack: z.string().max(8_000).optional(),
  page: z.string().max(300).optional(),
});

export function errorReportingController(db: Db, vault: Vault | undefined, platform: Platform, reporter: ErrorReporter) {
  const reportClientError = (req: Request, res: Response) => {
    const input = parse(res, browserError, req.body);
    if (!input) return;
    const error = new Error(input.message);
    error.name = input.name || "Error";
    error.stack = input.stack;
    // Ids in the address say who it was about, so they are taken out.
    reporter.report(error, { where: "web", page: input.page?.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ":id") });
    res.status(202).end();
  };

  const getErrorReporting = async (_req: Request, res: Response) => {
    if (!(await platform.roleOf(res.locals.user))) return sendError(res, 404, "not_found", "Route not found");
    // The id column holds the server name only; the address itself is never sent back.
    const [row] = await selectSentryHost(db);
    res.json({ available: !!vault, host: row?.host ?? null });
  };

  /** Only a super admin changes where errors go. */
  const superAdmin = async (res: Parameters<typeof sendError>[0]) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) sendError(res, 404, "not_found", "Route not found");
    else if (role !== "super_admin") sendError(res, 403, "forbidden", "Only a super admin can do this");
    return role === "super_admin";
  };

  const saveErrorReporting = async (req: Request, res: Response) => {
    if (!(await superAdmin(res))) return;
    const input = parse(res, dsnBody, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    const dsn = parseDsn(input.dsn);
    if (!dsn) return sendError(res, 400, "validation_failed", "Paste the DSN of a Sentry project. It looks like https://…@….ingest.sentry.io/123");
    const values = { clientId: dsn.host, clientSecretEncrypted: vault.seal(input.dsn.trim(), sealedForSentry) };
    await db.transaction(async (tx) => {
      await upsertSentry(tx, values);
      await record(tx, res.locals.user, { action: "error_reporting.saved", targetType: "oauth_app", details: { host: dsn.host } });
    });
    reporter.forget();
    res.json({ host: dsn.host });
  };

  const testErrorReporting = async (_req: Request, res: Response) => {
    if (!(await superAdmin(res))) return;
    const ok = await reporter.send(new Error("Test error from Uswah: error reporting works"), { where: "api" });
    res.json({ ok, message: ok ? "Sentry accepted the test error. It appears in your project in a moment." : "Sentry did not accept it. Check the DSN." });
  };

  const removeErrorReporting = async (_req: Request, res: Response) => {
    if (!(await superAdmin(res))) return;
    await db.transaction(async (tx) => {
      await deleteSentry(tx);
      await record(tx, res.locals.user, { action: "error_reporting.removed", targetType: "oauth_app" });
    });
    reporter.forget();
    res.status(204).end();
  };

  return { reportClientError, getErrorReporting, saveErrorReporting, testErrorReporting, removeErrorReporting };
}
