// Database queries for meta. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Vault } from "../utils/vault.js";
import { hubStore } from "../models/hub-store.model.js";
import { type Tx } from "../tools/types.js";
import { MetaService } from "../integrations/meta.js";

const { aiEmployees, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another project or to the other service. */
export const sealedFor = (projectId: string, service: MetaService) => `${service}-token:${projectId}`;

export type Config = { accountId: string };

export const stores = { facebook: hubStore<Config>("facebook"), instagram: hubStore<Config>("instagram") };

/** The account this employee may use, and what they may do. */
export async function employeeMeta(tx: Tx, orgId: string, employeeId: string, service: MetaService) {
  const found = await stores[service].employee(tx, orgId, employeeId);
  if (!found || found.connection.status !== "connected" || !found.connection.config.accountId) return undefined;
  return { level: found.level, projectId: found.projectId, accountId: found.connection.config.accountId, name: found.connection.accountLabel };
}

/** The token of a project, opened only when it is needed. */
export async function metaToken(tx: Tx, vault: Vault, orgId: string, projectId: string, service: MetaService) {
  const row = await stores[service].connection(tx, orgId, projectId);
  if (!row) return undefined;
  try {
    return vault.open(row.credentialEncrypted, sealedFor(projectId, service));
  } catch {
    return undefined;
  }
}

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function findEmployee(tx: Tx, orgId: string, projectId: string, employeeId: string) {
  return tx.select({ status: aiEmployees.status }).from(aiEmployees)
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)));
}
