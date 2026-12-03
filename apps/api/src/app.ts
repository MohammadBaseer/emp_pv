import { randomUUID } from "node:crypto";
import { toNodeHandler } from "better-auth/node";
import express, { type ErrorRequestHandler } from "express";
import type { Auth } from "./auth.js";
import { approvalRoutes } from "./approvals.js";
import { taskRoutes } from "./tasks.js";
import type { Llm } from "./llm.js";
import { runRoutes } from "./runs.js";
import { createWorker, type Worker } from "./worker.js";
import { DEFAULT_DAILY_RUN_LIMIT, usageRoutes } from "./usage.js";
import { modelRoutes } from "./models.js";
import { employeeRoutes } from "./employees.js";
import { checkOrigin, requireUser, sendError } from "./http.js";
import { jobDescriptionRoutes } from "./job-descriptions.js";
import { invitationRoutes, isPlatformAdmin, publicInvitationRoutes } from "./invitations.js";
import { listMemberships, organizationRoutes, type Db } from "./organizations.js";

export interface AppOptions {
  auth?: Auth;
  db?: Db;
  /** Model behind agent runs; without it, starting a run is refused. */
  llm?: Llm;
  /** Agent runs each organization may start per UTC day. */
  dailyRunLimit?: number;
  retryDelaysMs?: number[];
  /** Origins allowed to make changing requests. */
  allowedOrigins?: string[];
  /**
   * "invite_only" (default): people join through invitations; the public sign-up endpoint is closed.
   * "open": anyone can create an account (phase 2, once billing and usage limits exist).
   */
  signupMode?: SignupMode;
  /** Emails of platform administrators (case-insensitive). */
  platformAdminEmails?: string[];
  /** Web app origin, used in invitation links. */
  webOrigin?: string;
}

export const SIGNUP_MODES = ["invite_only", "open"] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

export function createApp({
  auth, db, llm, dailyRunLimit = DEFAULT_DAILY_RUN_LIMIT, retryDelaysMs, allowedOrigins = [], signupMode = "invite_only", platformAdminEmails = [], webOrigin = "http://localhost:3000",
}: AppOptions = {}) {
  const adminEmails = platformAdminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);
  const app = express();
  app.disable("x-powered-by");

  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader("X-Request-Id", res.locals.requestId);
    next();
  });
  // Closed before Better Auth sees it. Invitations create accounts server-side instead.
  if (auth && signupMode === "invite_only") {
    app.all("/api/auth/sign-up/*splat", (_req, res) => sendError(res, 403, "signup_closed", "Sign-up is by invitation only"));
  }
  // Better Auth reads the raw body, so it is mounted before express.json().
  if (auth) app.all("/api/auth/*splat", toNodeHandler(auth));
  app.use(express.json());

  // Liveness only: does not check Postgres or Redis yet.
  app.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Public: lets the web app show or hide its sign-up page.
  app.get("/api/v1/auth-config", (_req, res) => {
    res.json({ signupMode });
  });

  if (auth && db) {
    app.use("/api/v1", checkOrigin(allowedOrigins), publicInvitationRoutes(db, { auth }));

    const api = express.Router();
    api.use(checkOrigin(allowedOrigins), requireUser(auth));
    api.get("/me", async (_req, res) => {
      const { id, email, name } = res.locals.user;
      res.json({ id, email, name, isPlatformAdmin: isPlatformAdmin(adminEmails, email), organizations: await listMemberships(db, id) });
    });
    api.use(organizationRoutes(db));
    api.use(employeeRoutes(db));
    api.use(jobDescriptionRoutes(db));
    api.use(taskRoutes(db));
    // The server calls start() on this; without that it only works when woken by a new run.
    const worker: Worker | undefined = llm && createWorker(db, llm, { retryDelaysMs });
    app.locals.worker = worker;
    api.use(runRoutes(db, llm, dailyRunLimit, worker));
    api.use(approvalRoutes(db));
    api.use(usageRoutes(db, dailyRunLimit));
    api.use(modelRoutes(db, llm));
    api.use(invitationRoutes(db, { auth, webOrigin, platformAdminEmails: adminEmails }));
    // Unknown paths skip this router (and its sign-in check) so they still return 404.
    app.use("/api/v1", (req, res, next) => (/^\/(me|orgs|admin)(\/|$)/.test(req.path) ? api(req, res, next) : next()));
  }
  app.use((_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "Route not found", requestId: res.locals.requestId } });
  });

  // Error shape from docs/11-api-endpoints.md.
  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(res.locals.requestId, err);
    res.status(status).json({
      error: {
        code: status === 500 ? "internal_error" : "bad_request",
        message: status === 500 ? "Something went wrong" : "Invalid request",
        requestId: res.locals.requestId,
      },
    });
  };
  app.use(onError);

  return app;
}
