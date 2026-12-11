import { withOrg } from "@uswah/db";
import type { RequestHandler } from "express";
import { z } from "zod";
import { findMembership } from "../models/organizations.model.js";
import type { Db } from "../utils/db.js";
import { sendError } from "../utils/http.js";

const ROLES = ["viewer", "member", "admin", "owner"] as const;
type Role = (typeof ROLES)[number];

/** Requires at least `minimum` role in :orgId. Non-members get 404, so IDs are not confirmed to them. */
export function requireRole(db: Db, minimum: Role): RequestHandler<{ orgId: string }> {
  return async (req, res, next) => {
    const orgId = z.uuid().safeParse(req.params.orgId);
    if (!orgId.success) return sendError(res, 404, "not_found", "Organization not found");
    const [membership] = await withOrg(db, orgId.data, (tx) =>
      findMembership(tx, orgId.data, res.locals.user.id),
    );
    if (!membership) return sendError(res, 404, "not_found", "Organization not found");
    if (ROLES.indexOf(membership.role) < ROLES.indexOf(minimum)) {
      return sendError(res, 403, "forbidden", `Requires the ${minimum} role`);
    }
    // A suspended organization can be read, not changed.
    if (membership.status !== "active" && !["GET", "HEAD"].includes(req.method)) {
      return sendError(res, 403, "organization_suspended", "This organization is suspended. Nothing can be changed until it is reactivated.");
    }
    res.locals.role = membership.role;
    next();
  };
}
