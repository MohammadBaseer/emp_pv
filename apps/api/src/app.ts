import { randomUUID } from "node:crypto";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import express, { type ErrorRequestHandler } from "express";
import type { Auth } from "./auth.js";

export function createApp({ auth }: { auth?: Auth } = {}) {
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

  if (auth) {
    app.get("/api/v1/me", async (req, res) => {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (!session) {
        res.status(401).json({ error: { code: "unauthorized", message: "Sign in required", requestId: res.locals.requestId } });
        return;
      }
      const { id, email, name } = session.user;
      res.json({ id, email, name });
    });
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
