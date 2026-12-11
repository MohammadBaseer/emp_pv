// Database queries for platform dashboard. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, count, desc, eq, gt, isNull, type SQL } from "drizzle-orm";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";

const { invitations, memberships, organizations, platformInvitations: signups, projects, users } = schema;

export function countUsers(db: Db) {
  return db.select({ total: count(), disabled: count(users.disabledAt) }).from(users);
}

export function countOrganizations(tx: Tx) {
  return tx.select({ total: count(), suspended: count(organizations.suspendedAt) }).from(organizations);
}

export function countProjects(tx: Tx) {
  return tx.select({ total: count(), archived: count(projects.archivedAt) }).from(projects);
}

export function countOpenInvitations(tx: Tx, now: Date) {
  return tx.select({ n: count() }).from(invitations)
    .where(and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, now)));
}

export function countOpenSignups(tx: Tx, now: Date) {
  return tx.select({ n: count() }).from(signups)
    .where(and(isNull(signups.acceptedAt), isNull(signups.revokedAt), gt(signups.expiresAt, now)));
}

export function findOrganization(tx: Tx, orgId: string) {
  return tx.select({
      id: organizations.id, name: organizations.name, slug: organizations.slug, plan: organizations.plan, status: organizations.status,
      createdAt: organizations.createdAt, suspendedAt: organizations.suspendedAt, suspensionReason: organizations.suspensionReason,
    }).from(organizations).where(eq(organizations.id, orgId));
}

export function selectMembers(tx: Tx, orgId: string) {
  return tx.select({ userId: users.id, name: users.name, email: users.email, role: memberships.role, disabledAt: users.disabledAt })
    .from(memberships).innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.organizationId, orgId)).orderBy(asc(users.name));
}

export function selectProjectsOf(tx: Tx, orgId: string) {
  return tx.select({ id: projects.id, name: projects.name, key: projects.key, createdAt: projects.createdAt, archivedAt: projects.archivedAt })
    .from(projects).where(eq(projects.organizationId, orgId)).orderBy(asc(projects.name));
}

export function selectOpenInvitations(tx: Tx, orgId: string) {
  return tx.select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt })
    .from(invitations).where(and(eq(invitations.organizationId, orgId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
    .orderBy(desc(invitations.createdAt));
}

export function searchProjects(tx: Tx, where: SQL | undefined, input: { limit: number; offset: number }) {
  return tx.select({
      id: projects.id, name: projects.name, key: projects.key, createdAt: projects.createdAt, archivedAt: projects.archivedAt,
      organizationId: organizations.id, organization: organizations.name,
    }).from(projects).innerJoin(organizations, eq(organizations.id, projects.organizationId))
      .where(where).orderBy(desc(projects.createdAt), asc(projects.id)).limit(input.limit).offset(input.offset);
}

export function countMatchingProjects(tx: Tx, where: SQL | undefined) {
  return tx.select({ n: count() }).from(projects).innerJoin(organizations, eq(organizations.id, projects.organizationId)).where(where);
}

export function searchInvitations(tx: Tx, where: SQL | undefined, input: { limit: number; offset: number }) {
  return tx.select({
      id: invitations.id, email: invitations.email, role: invitations.role, createdAt: invitations.createdAt, expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt, organizationId: organizations.id, organization: organizations.name,
    }).from(invitations).innerJoin(organizations, eq(organizations.id, invitations.organizationId))
      .where(where).orderBy(desc(invitations.createdAt), asc(invitations.id)).limit(input.limit).offset(input.offset);
}

export function countMatchingInvitations(tx: Tx, where: SQL | undefined) {
  return tx.select({ n: count() }).from(invitations).innerJoin(organizations, eq(organizations.id, invitations.organizationId)).where(where);
}
