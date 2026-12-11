// Who may open the platform's own pages (/admin). Customers' roles do not count here.
import type { RequestHandler } from "express";
import type { Platform, PlatformRole } from "../services/platform.service.js";
import { sendError } from "../utils/http.js";

/** Hidden (404) from everyone who does not run the platform; managing admins needs a super admin. */
export const requirePlatformRole = (platform: Platform) => (needed: PlatformRole): RequestHandler => async (_req, res, next) => {
  const role = await platform.roleOf(res.locals.user);
  if (!role) return sendError(res, 404, "not_found", "Route not found");
  if (needed === "super_admin" && role !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this");
  next();
};

/** Hidden (404) from everyone who does not run the platform. Their platform role is put in res.locals. */
export const requirePlatformAdmin = (platform: Platform): RequestHandler => async (_req, res, next) => {
  const role = await platform.roleOf(res.locals.user);
  if (!role) return sendError(res, 404, "not_found", "Route not found");
  res.locals.platformRole = role;
  next();
};
