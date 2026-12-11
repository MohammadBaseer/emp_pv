// Database queries for invitations. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, lte, sql, type SQL } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { invitations, memberships, organizations, platformInvitations: signups, users } = schema;

export const STATUSES = ["pending", "accepted", "expired", "revoked"] as const;

/** The same rule in SQL, for the platform's list. */
export const signupStatus = (status: (typeof STATUSES)[number]) => {
  if (status === "accepted") return isNotNull(signups.acceptedAt);
  if (status === "revoked") return and(isNull(signups.acceptedAt), isNotNull(signups.revokedAt));
  const open = and(isNull(signups.acceptedAt), isNull(signups.revokedAt));
  return and(open, status === "pending" ? gt(signups.expiresAt, new Date()) : lte(signups.expiresAt, new Date()));
};

export const pending = () => and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, new Date()));

export function selectMembers(tx: Tx, orgId: string) {
  return tx
    .select({ userId: memberships.userId, role: memberships.role, name: users.name, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organizationId, orgId))
    .orderBy(asc(users.name));
}

export function selectPendingInvitations(tx: Tx, orgId: string) {
  return tx
    .select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt, createdAt: invitations.createdAt })
    .from(invitations)
    .where(and(eq(invitations.organizationId, orgId), pending()))
    .orderBy(asc(invitations.createdAt));
}

export function findMemberByEmail(tx: Tx, orgId: string, email: string) {
  return tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.organizationId, orgId), eq(users.email, email)));
}

export function findOrganizationName(tx: Tx, orgId: string) {
  return tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgId));
}

export function revokeOpenInvitation(tx: Tx, orgId: string, invitationId: string) {
  return tx
    .update(invitations)
    .set({ revokedAt: new Date() })
    .where(and(eq(invitations.id, invitationId), eq(invitations.organizationId, orgId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
    .returning({ id: invitations.id });
}

export function searchOrganizations(tx: Tx, where: SQL | undefined, input: { limit: number; offset: number }) {
  return tx
    .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, plan: organizations.plan, createdAt: organizations.createdAt, status: organizations.status, suspensionReason: organizations.suspensionReason })
    .from(organizations)
    .where(where)
    .orderBy(asc(organizations.name), asc(organizations.id))
    .limit(input.limit)
    .offset(input.offset);
}

export function countOrganizations(tx: Tx, where: SQL | undefined) {
  return tx.select({ n: count() }).from(organizations).where(where);
}

export function countMembersOf(tx: Tx, ids: string[]) {
  return tx.select({ id: memberships.organizationId, n: count() }).from(memberships).where(inArray(memberships.organizationId, ids)).groupBy(memberships.organizationId);
}

export function countPendingOf(tx: Tx, ids: string[]) {
  return tx.select({ id: invitations.organizationId, n: count() }).from(invitations).where(and(pending(), inArray(invitations.organizationId, ids))).groupBy(invitations.organizationId);
}

export function findOwnerInvitation(tx: Tx, orgId: string, invitationId: string) {
  return tx.select({ id: invitations.id, email: invitations.email }).from(invitations)
    .where(and(eq(invitations.id, invitationId), eq(invitations.organizationId, orgId), eq(invitations.role, "owner"), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
}

export function revokeInvitationById(tx: Tx, invitationId: string, orgId: string) {
  return tx.update(invitations).set({ revokedAt: new Date() }).where(and(eq(invitations.id, invitationId), eq(invitations.organizationId, orgId)));
}

export function insertOrganization(tx: Tx, id: string, name: string, slug: string) {
  return tx.insert(organizations).values({ id, name: name, slug: slug });
}

export function searchSignups(tx: Tx, input: { status?: (typeof STATUSES)[number]; q?: string; before?: string; limit: number }) {
  return tx.select({ row: signups, organization: organizations.name }).from(signups)
    .leftJoin(organizations, eq(organizations.id, signups.createdOrganizationId))
    .where(and(
      input.status ? signupStatus(input.status) : undefined,
      // The search text is matched literally.
      input.q ? ilike(sql`${signups.email}::text`, `%${input.q.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
      input.before ? lt(signups.createdAt, new Date(input.before)) : undefined,
    ))
    .orderBy(desc(signups.createdAt)).limit(input.limit);
}

export function revokeSignupsFor(tx: Tx, email: string, now: Date) {
  return tx.update(signups).set({ revokedAt: now }).where(and(eq(signups.email, email), isNull(signups.acceptedAt), isNull(signups.revokedAt)));
}

export function insertSignup(tx: Tx, userId: string, email: string, tokenHash: string, expiresAt: Date) {
  return tx.insert(signups).values({ email: email, tokenHash: tokenHash, invitedBy: userId, expiresAt: expiresAt }).returning();
}

export function renewSignup(tx: Tx, signupId: string, tokenHash: string, expiresAt: Date) {
  return tx.update(signups).set({ tokenHash: tokenHash, expiresAt: expiresAt })
    .where(and(eq(signups.id, signupId), isNull(signups.acceptedAt), isNull(signups.revokedAt))).returning();
}

export function findSignup(tx: Tx, signupId: string) {
  return tx.select({ id: signups.id }).from(signups).where(eq(signups.id, signupId));
}

export function revokeSignupById(tx: Tx, signupId: string) {
  return tx.update(signups).set({ revokedAt: new Date() })
    .where(and(eq(signups.id, signupId), isNull(signups.acceptedAt), isNull(signups.revokedAt))).returning();
}

export function revokeEarlierInvitations(tx: Tx, organizationId: string, emailAddress: string, now: Date) {
  return tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(and(eq(invitations.organizationId, organizationId), eq(invitations.email, emailAddress), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
}

export function insertInvitation(tx: Tx, organizationId: string, emailAddress: string, role: (typeof invitations.$inferSelect)["role"], invitedBy: string, tokenHash: string, expiresAt: Date) {
  return tx
    .insert(invitations)
    .values({ organizationId, email: emailAddress, role, invitedBy, tokenHash: tokenHash, expiresAt: expiresAt })
    .returning({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt });
}
