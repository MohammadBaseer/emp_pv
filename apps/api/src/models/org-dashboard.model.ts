// Database queries for org dashboard. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, count, desc, eq, gte, lt, ne, sum, type SQL } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, approvals, auditLog, memberships, organizations, projects, tasks, usageRecords } = schema;

export function countMembers(tx: Tx, orgId: string) {
  return tx.select({ n: count() }).from(memberships).where(eq(memberships.organizationId, orgId));
}

export function countProjects(tx: Tx, orgId: string) {
  return tx.select({ total: count(), archived: count(projects.archivedAt) }).from(projects).where(eq(projects.organizationId, orgId));
}

export function countEmployeesByStatus(tx: Tx, orgId: string) {
  return tx.select({ status: aiEmployees.status, n: count() }).from(aiEmployees).where(eq(aiEmployees.organizationId, orgId)).groupBy(aiEmployees.status);
}

export function countOpenTasks(tx: Tx, orgId: string) {
  return tx.select({ n: count() }).from(tasks).where(and(eq(tasks.organizationId, orgId), ne(tasks.status, "done")));
}

export function countPendingApprovals(tx: Tx, orgId: string) {
  return tx.select({ n: count() }).from(approvals).where(and(eq(approvals.organizationId, orgId), eq(approvals.status, "pending")));
}

export function sumUsageSince(tx: Tx, orgId: string, since: Date) {
  return tx.select({ runs: count(), cost: sum(usageRecords.costMicroUsd) }).from(usageRecords)
    .where(and(eq(usageRecords.organizationId, orgId), gte(usageRecords.createdAt, since)));
}

export function lockOrganizationName(tx: Tx, own: SQL) {
  return tx.select({ name: organizations.name }).from(organizations).where(own).for("update");
}

export function updateOrganizationName(tx: Tx, own: SQL, name: string) {
  return tx.update(organizations).set({ name: name }).where(own);
}

export function selectAuditLog(tx: Tx, orgId: string, input: { before?: string; limit: number }) {
  return tx
    .select({ id: auditLog.id, actorEmail: auditLog.actorEmail, action: auditLog.action, details: auditLog.details, createdAt: auditLog.createdAt })
    .from(auditLog)
    .where(and(eq(auditLog.organizationId, orgId), input.before ? lt(auditLog.createdAt, new Date(input.before)) : undefined))
    .orderBy(desc(auditLog.createdAt)).limit(input.limit);
}
