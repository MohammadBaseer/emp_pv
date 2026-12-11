// Database queries for refine. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { projects } = schema;

export function findProjectModel(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ model: projects.llmModel, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt }).from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}
