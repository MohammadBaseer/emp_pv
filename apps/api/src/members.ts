// Changing roles and removing members. An organization always keeps at least one owner.
import { schema, withOrg } from "@uswah/db";
import { and, count, eq, isNull, or } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { recordInOrg } from "./models/org-log.model.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { invitations, memberships, organizations, tasks, users } = schema;
type Role = (typeof schema.orgRole.enumValues)[number];

const roleChange = z.strictObject({ role: z.enum(schema.orgRole.enumValues) });

const notFound = (res: Response) => sendError(res, 404, "not_found", "Member not found");

export function memberRoutes(db: Db) {
  const router = Router();

  /**
   * Applies `role` to a member, or removes them when it is null. The checks run again inside the
   * transaction, one change at a time per organization, so two owners cannot demote each other at once.
   */
  async function change(res: Response, orgId: string, rawUserId: string, role: Role | null) {
    const userId = z.uuid().safeParse(rawUserId);
    if (!userId.success) return notFound(res);
    const actor = res.locals.user as { id: string; email: string };
    const self = userId.data === actor.id;
    const respond = await withOrg(db, orgId, async (tx) => {
      await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)).for("update");
      const of = (id: string) => and(eq(memberships.organizationId, orgId), eq(memberships.userId, id));
      const [own] = await tx.select({ role: memberships.role }).from(memberships).where(of(actor.id));
      if (!own) return () => sendError(res, 404, "not_found", "Organization not found");
      const leaving = self && role === null;
      const manages = own.role === "owner" || own.role === "admin";
      if (!manages && !leaving) return () => sendError(res, 403, "forbidden", "Requires the admin role");
      const [target] = await tx.select({ role: memberships.role, email: users.email }).from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId)).where(of(userId.data));
      if (!target) return () => notFound(res);
      if (own.role !== "owner" && !leaving && (target.role === "owner" || role === "owner")) {
        return () => sendError(res, 403, "forbidden", "Only owners can change who is an owner");
      }
      if (role === target.role) return () => res.json({ userId: userId.data, role });
      if (target.role === "owner") {
        const [owners] = await tx.select({ n: count() }).from(memberships)
          .where(and(eq(memberships.organizationId, orgId), eq(memberships.role, "owner")));
        if (owners!.n < 2) return () => sendError(res, 409, "last_owner", "An organization needs an owner. Make someone else an owner first.");
      }

      if (role) await tx.update(memberships).set({ role }).where(of(userId.data));
      else {
        await tx.delete(memberships).where(of(userId.data));
        await tx.update(tasks).set({ assigneeUserId: null }).where(and(eq(tasks.organizationId, orgId), eq(tasks.assigneeUserId, userId.data)));
      }
      // Open links must not outlive the right to create them, or let a removed person back in.
      if (role !== "owner") {
        const mayStillInvite = role === "admin";
        await tx.update(invitations).set({ revokedAt: new Date() }).where(and(
          eq(invitations.organizationId, orgId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt),
          or(
            mayStillInvite ? and(eq(invitations.invitedBy, userId.data), eq(invitations.role, "owner")) : eq(invitations.invitedBy, userId.data),
            role ? undefined : eq(invitations.email, target.email),
          ),
        ));
      }
      await recordInOrg(tx, orgId, actor, {
        action: role ? "member.role_changed" : self ? "member.left" : "member.removed",
        targetType: "member",
        targetId: userId.data,
        details: { email: target.email, from: target.role, ...(role ? { to: role } : {}) },
      });
      return () => (role ? res.json({ userId: userId.data, role }) : res.status(204).end());
    });
    respond();
  }

  router.patch("/orgs/:orgId/members/:userId", requireRole(db, "admin"), async (req, res) => {
    const { orgId, userId } = req.params as { orgId: string; userId: string };
    const input = parse(res, roleChange, req.body);
    if (input) await change(res, orgId, userId, input.role);
  });

  // Any member may call this to leave; removing someone else needs an admin, checked in `change`.
  router.delete("/orgs/:orgId/members/:userId", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, userId } = req.params as { orgId: string; userId: string };
    await change(res, orgId, userId, null);
  });

  return router;
}
