import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");

  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader("X-Request-Id", res.locals.requestId);
    next();
  });
  app.use(express.json());

  // Liveness only: does not check Postgres or Redis yet.
  app.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok" });
  });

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
