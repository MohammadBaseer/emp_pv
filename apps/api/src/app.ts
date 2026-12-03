import { randomUUID } from "node:crypto";
import { toNodeHandler } from "better-auth/node";
import express, { type ErrorRequestHandler } from "express";
import type { Auth } from "./auth.js";
import { employeeRoutes } from "./employees.js";
import { checkOrigin, requireUser } from "./http.js";
import { listMemberships, organizationRoutes, type Db } from "./organizations.js";

export interface AppOptions {
  auth?: Auth;
  db?: Db;
  /** Origins allowed to make changing requests. */
  allowedOrigins?: string[];
}

export function createApp({ auth, db, allowedOrigins = [] }: AppOptions = {}) {
  const app = express();
  app.disable("x-powered-by");

  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader("X-Request-Id", res.locals.requestId);
    next();
  });
  // Better Auth reads the raw body, so it is mounted before express.json().
  if (auth) app.all("/api/auth/*splat", toNodeHandler(auth));
  app.use(express.json());

  // Liveness only: does not check Postgres or Redis yet.
  app.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  if (auth && db) {
    const api = express.Router();
    api.use(checkOrigin(allowedOrigins), requireUser(auth));
    api.get("/me", async (_req, res) => {
      const { id, email, name } = res.locals.user;
      res.json({ id, email, name, organizations: await listMemberships(db, id) });
    });
    api.use(organizationRoutes(db));
    api.use(employeeRoutes(db));
    // Unknown paths skip this router (and its sign-in check) so they still return 404.
    app.use("/api/v1", (req, res, next) => (/^\/(me|orgs)(\/|$)/.test(req.path) ? api(req, res, next) : next()));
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
