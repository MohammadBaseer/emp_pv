import { fromNodeHeaders } from "better-auth/node";
import type { Request, RequestHandler } from "express";
import type { Auth } from "../config/auth.js";
import { sendError } from "../utils/http.js";

/** Rejects requests without a session and puts the user in res.locals. */
export function requireUser(auth: Auth): RequestHandler {
  return async (req: Request, res, next) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) return sendError(res, 401, "unauthorized", "Sign in required");
    res.locals.user = session.user;
    next();
  };
}

/** Cross-site request protection for our cookie-authenticated routes. */
export function checkOrigin(allowed: string[]): RequestHandler {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && !allowed.includes(origin)) {
      return sendError(res, 403, "forbidden_origin", "Origin not allowed");
    }
    next();
  };
}
