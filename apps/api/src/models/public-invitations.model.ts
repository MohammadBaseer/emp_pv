// Database queries for public invitations. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq, sql } from "drizzle-orm";
import { type Db } from "../utils/db.js";
import { signupStatus, pending } from "../models/invitations.model.js";
import { type Tx } from "../tools/types.js";

const { invitations, memberships, organizations, platformInvitations: signups, users } = schema;

export function findInvitationByToken(tx: Tx, tokenHash: string) {
  return tx
    .select({
      id: invitations.id, organizationId: invitations.organizationId, organizationName: organizations.name, organizationStatus: organizations.status,
      email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt,
    })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .where(eq(invitations.tokenHash, tokenHash));
}

export function findSignupByToken(tx: Tx, tokenHash: string) {
  return tx.select().from(signups).where(eq(signups.tokenHash, tokenHash));
}

export function findAccount(db: Db, address: string) {
  return db.select({ id: users.id }).from(users).where(eq(users.email, address));
}

export function confirmEmail(db: Db, userId: string) {
  return db.update(users).set({ emailVerified: true }).where(eq(users.id, userId));
}

export function allowInviteToken(tx: Tx, tokenHash: string) {
  return tx.execute(sql`select set_config('app.invite_token_hash', ${tokenHash}, true)`);
}

export function claimSignup(tx: Tx, signupId: string, tokenHash: string) {
  return tx.update(signups).set({ acceptedAt: new Date() })
    .where(and(eq(signups.id, signupId), eq(signups.tokenHash, tokenHash), signupStatus("pending")))
    .returning({ id: signups.id });
}

export function insertOwnOrganization(tx: Tx, organizationId: string, slug: string, name: string) {
  return tx.insert(organizations).values({ id: organizationId, name: name, slug: slug });
}

export function insertOwner(tx: Tx, organizationId: string, userId: string) {
  return tx.insert(memberships).values({ organizationId, userId, role: "owner" });
}

export function linkSignup(tx: Tx, signupId: string, organizationId: string) {
  return tx.update(signups).set({ createdOrganizationId: organizationId }).where(eq(signups.id, signupId));
}

export function claimInvitation(tx: Tx, invitationId: string) {
  return tx
    .update(invitations)
    .set({ acceptedAt: new Date() })
    .where(and(eq(invitations.id, invitationId), pending()))
    .returning({ id: invitations.id });
}

export function addMember(tx: Tx, organizationId: string, userId: string, role: (typeof memberships.$inferInsert)["role"]) {
  return tx.insert(memberships).values({ organizationId: organizationId, userId, role: role }).onConflictDoNothing().returning({ userId: memberships.userId });
}
