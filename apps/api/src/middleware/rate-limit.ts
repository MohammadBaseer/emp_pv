// Limits how fast one address may call the API, so one client cannot flood it or run up the AI bill.
// Counted per address in memory: one API process, and the proxy in front must be trusted (`trust proxy`) or every person
// would share one address. Sign-in and two-factor already have their own limits inside Better Auth.
import type { RequestHandler } from "express";
import { rateLimit, type RateLimitExceededEventHandler } from "express-rate-limit";
import { sendError } from "../utils/http.js";

export interface RateLimitOptions {
  /** Requests per minute for any call. */
  perMinute: number;
  /** Requests per minute for the calls that start AI work or fetch outside pages. */
  heavyPerMinute: number;
}

export const DEFAULT_RATE_LIMITS: RateLimitOptions = { perMinute: 600, heavyPerMinute: 40 };

/** Calls that start AI work or reach outside: a run, a chat message, a web page fetch, an eval run, a refine. */
export const isHeavy = (method: string, path: string) =>
  method === "POST" && /\/(runs|chat|documents\/from-url|evals|job-descriptions\/refine)$/.test(path.replace(/\/+$/, ""));

export function createRateLimits({ perMinute, heavyPerMinute }: RateLimitOptions): RequestHandler[] {
  const common = {
    windowMs: 60_000,
    standardHeaders: "draft-7" as const,
    legacyHeaders: false,
    handler: ((_req, res, _next, options) => {
      res.setHeader("Retry-After", String(Math.ceil(options.windowMs / 1000)));
      sendError(res, 429, "rate_limited", "Too many requests. Wait a minute and try again.");
    }) as RateLimitExceededEventHandler,
  };
  const general = rateLimit({ ...common, limit: perMinute, validate: { trustProxy: false, xForwardedForHeader: false } });
  const heavy = rateLimit({ ...common, limit: heavyPerMinute, skip: (req) => !isHeavy(req.method, req.path), validate: { trustProxy: false, xForwardedForHeader: false } });
  return [general, heavy];
}
