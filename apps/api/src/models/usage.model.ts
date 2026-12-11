// Database queries for usage. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, count, eq, gte, sum } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { projects, usageRecords } = schema;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectUsageByEmployee(tx: Tx, orgId: string, projectId: string, since: Date) {
  return tx
    .select({ employeeId: usageRecords.employeeId, cost: sum(usageRecords.costMicroUsd), runs: count() })
    .from(usageRecords)
    .where(and(eq(usageRecords.organizationId, orgId), eq(usageRecords.projectId, projectId), gte(usageRecords.createdAt, since)))
    .groupBy(usageRecords.employeeId);
}

export function countUsageSince(tx: Tx, orgId: string, since: Date) {
  return tx.select({ n: count() }).from(usageRecords).where(and(eq(usageRecords.organizationId, orgId), gte(usageRecords.createdAt, since)));
}

export function sumEmployeeUsageSince(tx: Tx, orgId: string, employeeId: string, since: Date) {
  return tx.select({ total: sum(usageRecords.costMicroUsd) }).from(usageRecords)
    .where(and(eq(usageRecords.organizationId, orgId), eq(usageRecords.employeeId, employeeId), gte(usageRecords.createdAt, since)));
}
