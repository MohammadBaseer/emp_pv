// Database queries for members. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, count, eq, isNull, or, type SQL } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { invitations, memberships, organizations, tasks, users } = schema;

export function lockOrganization(tx: Tx, orgId: string) {
  return tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, orgId)).for("update");
}

export function selectActorRole(tx: Tx, where: SQL | undefined) {
  return tx.select({ role: memberships.role }).from(memberships).where(where);
}

export function selectTarget(tx: Tx, where: SQL | undefined) {
  return tx.select({ role: memberships.role, email: users.email }).from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId)).where(where);
}

export function countOwners(tx: Tx, orgId: string) {
  return tx.select({ n: count() }).from(memberships)
    .where(and(eq(memberships.organizationId, orgId), eq(memberships.role, "owner")));
}

export function updateRole(tx: Tx, where: SQL | undefined, role: (typeof memberships.$inferSelect)["role"]) {
  return tx.update(memberships).set({ role }).where(where);
}

export function deleteMembership(tx: Tx, where: SQL | undefined) {
  return tx.delete(memberships).where(where);
}

export function unassignTasks(tx: Tx, orgId: string, userId: string) {
  return tx.update(tasks).set({ assigneeUserId: null }).where(and(eq(tasks.organizationId, orgId), eq(tasks.assigneeUserId, userId)));
}

export function revokeInvitations(tx: Tx, orgId: string, userId: string, mayStillInvite: boolean, role: string | null | undefined, email: string) {
  return tx.update(invitations).set({ revokedAt: new Date() }).where(and(
      eq(invitations.organizationId, orgId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt),
      or(
        mayStillInvite ? and(eq(invitations.invitedBy, userId), eq(invitations.role, "owner")) : eq(invitations.invitedBy, userId),
        role ? undefined : eq(invitations.email, email),
      ),
    ));
}
