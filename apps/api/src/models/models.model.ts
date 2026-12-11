// Database queries for models. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { projects } = schema;

export const own = (orgId: string, projectId: string) => and(eq(projects.id, projectId), eq(projects.organizationId, orgId));

export function selectProjectModel(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ model: projects.llmModel }).from(projects).where(own(orgId, projectId));
}

export function updateProjectModel(tx: Tx, orgId: string, projectId: string, model: string | null) {
  return tx.update(projects).set({ llmModel: model }).where(own(orgId, projectId)).returning({ model: projects.llmModel });
}
