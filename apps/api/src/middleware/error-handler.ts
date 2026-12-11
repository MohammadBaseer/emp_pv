// The answers for an unknown path and for a request that failed.
import { type ErrorRequestHandler, type Express, type RequestHandler } from "express";

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "not_found", message: "Route not found", requestId: res.locals.requestId } });
};

// Error shape from docs/11-api-endpoints.md.
export function errorHandler(app: Express): ErrorRequestHandler {
  return (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) {
      console.error(res.locals.requestId, err);
      app.locals.reporter?.report(err, { where: "api", requestId: res.locals.requestId });
    }
    res.status(status).json({
      error: {
        code: status === 500 ? "internal_error" : "bad_request",
        message: status === 500 ? "Something went wrong" : "Invalid request",
        requestId: res.locals.requestId,
      },
    });
  };
}
