// What each person is emailed about, per organization. Everyone changes only their own choice.
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { memberships } = schema;

const choice = z.strictObject({ approvalEmails: z.boolean() });

export function notificationRoutes(db: Db, emailSetUp: boolean) {
  const router = Router();
  const own = (res: Response, orgId: string) => and(eq(memberships.organizationId, orgId), eq(memberships.userId, res.locals.user.id));
  const path = "/orgs/:orgId/me/notifications";

  router.get(path, requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const [row] = await withOrg(db, orgId, (tx) => tx.select({ approvalEmails: memberships.approvalEmails }).from(memberships).where(own(res, orgId)));
    // `emailSetUp`: whether this server can send anything at all. Viewers decide nothing, so get none.
    res.json({ ...row, emailSetUp, canDecide: res.locals.role !== "viewer" });
  });

  router.put(path, requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, choice, req.body);
    if (!input) return;
    await withOrg(db, orgId, (tx) => tx.update(memberships).set(input).where(own(res, orgId)));
    res.json({ ...input, emailSetUp, canDecide: res.locals.role !== "viewer" });
  });

  return router;
}
