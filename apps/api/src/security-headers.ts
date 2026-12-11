// Headers every API answer carries (SEC-17, SEC-21). The API only returns JSON and redirects, so it may load and
// embed nothing, and no page may frame it.
import type { RequestHandler } from "express";

export const API_SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  // Browsers ignore this over plain http, so it only takes effect where the site really uses https.
  "Strict-Transport-Security": "max-age=15552000",
};

export const securityHeaders: RequestHandler = (_req, res, next) => {
  for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) res.setHeader(name, value);
  next();
};
