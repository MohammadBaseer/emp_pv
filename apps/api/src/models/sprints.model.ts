// Database queries for sprints. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, count, eq } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { projects, sprints } = schema;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function selectSprints(tx: Tx, orgId: string, projectId: string) {
  return tx.select().from(sprints).where(and(eq(sprints.projectId, projectId), eq(sprints.organizationId, orgId))).orderBy(asc(sprints.startDay), asc(sprints.createdAt));
}

export function lockProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");
}

export function countSprints(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ total: count() }).from(sprints).where(and(eq(sprints.projectId, projectId), eq(sprints.organizationId, orgId)));
}

export function insertSprint(tx: Tx, orgId: string, projectId: string, input: { name: string; startDay: string; endDay: string }) {
  return tx.insert(sprints).values({ ...input, organizationId: orgId, projectId }).returning();
}

export function deleteSprintById(tx: Tx, orgId: string, sprintId: string) {
  return tx.delete(sprints).where(and(eq(sprints.id, sprintId), eq(sprints.organizationId, orgId))).returning({ id: sprints.id });
}
