// Database queries for integrations. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq, inArray } from "drizzle-orm";
import { GOOGLE_SERVICES, type GoogleService } from "../models/google-connections.model.js";
import { type Provider } from "../integrations/catalog.js";
import { type Tx } from "../tools/types.js";

const { aiEmployees, integrationGrants: grants, integrations, memberships, organizations, projects } = schema;

export const connectionOf = (orgId: string, projectId: string, service: GoogleService) =>
  and(eq(integrations.projectId, projectId), eq(integrations.provider, service), eq(integrations.organizationId, orgId));

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectConnections(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ provider: integrations.provider, accountLabel: integrations.accountLabel, status: integrations.status, scopes: integrations.scopes, checkedAt: integrations.checkedAt, createdAt: integrations.createdAt })
    .from(integrations).where(and(eq(integrations.projectId, projectId), eq(integrations.organizationId, orgId)));
}

export function selectGrants(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ employeeId: grants.employeeId, provider: grants.provider, level: grants.level, scope: grants.scope })
    .from(grants).where(and(eq(grants.projectId, projectId), eq(grants.organizationId, orgId)));
}

export function findEmployee(tx: Tx, orgId: string, projectId: string, employeeId: string) {
  return tx.select({ id: aiEmployees.id }).from(aiEmployees).where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.projectId, projectId), eq(aiEmployees.organizationId, orgId)));
}

export function findConnection(tx: Tx, orgId: string, projectId: string, provider: Provider) {
  return tx.select({ status: integrations.status }).from(integrations)
    .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, provider), eq(integrations.organizationId, orgId)));
}

export function findGrant(tx: Tx, orgId: string, employeeId: string, provider: Provider) {
  return tx.select({ scope: grants.scope }).from(grants).where(and(eq(grants.employeeId, employeeId), eq(grants.provider, provider), eq(grants.organizationId, orgId)));
}

export function upsertGrant(tx: Tx, orgId: string, projectId: string, employeeId: string, provider: Provider, values: { level: "read" | "write"; scope: Record<string, unknown> }) {
  return tx.insert(grants).values({ employeeId, provider: provider, organizationId: orgId, projectId, ...values })
    .onConflictDoUpdate({ target: [grants.employeeId, grants.provider], set: values });
}

export function deleteGrant(tx: Tx, orgId: string, projectId: string, employeeId: string, provider: Provider) {
  return tx.delete(grants).where(and(eq(grants.employeeId, employeeId), eq(grants.provider, provider), eq(grants.projectId, projectId), eq(grants.organizationId, orgId)));
}

export function selectCredential(tx: Tx, orgId: string, projectId: string, service: GoogleService) {
  return tx.select({ sealed: integrations.credentialEncrypted }).from(integrations).where(connectionOf(orgId, projectId, service));
}

export function setConnectionStatus(tx: Tx, orgId: string, projectId: string, service: GoogleService, revoked: boolean, ok: boolean) {
  return tx.update(integrations).set({ status: revoked ? "needs_reconnect" : "connected", ...(ok ? { checkedAt: new Date() } : {}) })
    .where(connectionOf(orgId, projectId, service));
}

export function deleteConnection(tx: Tx, orgId: string, projectId: string, service: GoogleService) {
  return tx.delete(integrations).where(connectionOf(orgId, projectId, service)).returning({ account: integrations.accountLabel });
}

export function findSharedAccount(tx: Tx, orgId: string, account: string) {
  return tx.select({ provider: integrations.provider }).from(integrations)
    .where(and(eq(integrations.organizationId, orgId), eq(integrations.accountLabel, account), inArray(integrations.provider, [...GOOGLE_SERVICES])));
}

export function findMemberRole(tx: Tx, orgId: string, userId: string) {
  return tx.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId)));
}

export function findOrganizationStatus(tx: Tx, orgId: string) {
  return tx.select({ status: organizations.status }).from(organizations).where(eq(organizations.id, orgId));
}

export function upsertConnection(tx: Tx, orgId: string, projectId: string, service: GoogleService, values: Pick<typeof integrations.$inferInsert, "accountLabel" | "credentialEncrypted" | "scopes" | "status" | "checkedAt">) {
  return tx.insert(integrations).values({ projectId, provider: service, organizationId: orgId, ...values })
    .onConflictDoUpdate({ target: [integrations.projectId, integrations.provider], set: values });
}
