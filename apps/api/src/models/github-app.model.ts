// Database queries for github app. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { memberships, projects } = schema;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function findMemberRole(tx: Tx, orgId: string, userId: string) {
  return tx.select({ role: memberships.role }).from(memberships)
    .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId)));
}

export function findOrganizationStatus(tx: Tx, orgId: string) {
  return tx.select({ status: schema.organizations.status }).from(schema.organizations).where(eq(schema.organizations.id, orgId));
}
