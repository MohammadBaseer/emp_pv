// Database queries for linear. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Vault } from "../utils/vault.js";
import { hubStore } from "../models/hub-store.model.js";
import { type Tx } from "../tools/types.js";
import { LinearTeam } from "../integrations/linear.js";

const { aiEmployees, projects } = schema;

/** What a stored key is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `linear-key:${projectId}`;

/** What the hub keeps for Linear besides the key. */
export const store = hubStore<{ workspaceId: string; urlKey: string; userName: string; teams: LinearTeam[] }>("linear");

/** The workspace and teams this employee may use, and what they may do. */
export async function employeeLinear(tx: Tx, orgId: string, employeeId: string) {
  const found = await store.employee(tx, orgId, employeeId);
  if (!found || found.connection.status !== "connected") return undefined;
  const { teams = [], urlKey = "" } = found.connection.config;
  return teams.length ? { level: found.level, projectId: found.projectId, workspace: found.connection.accountLabel, urlKey, teams } : undefined;
}

/** The key of a project, opened only when it is needed. */
export async function linearKey(tx: Tx, vault: Vault, orgId: string, projectId: string) {
  const row = await store.connection(tx, orgId, projectId);
  if (!row) return undefined;
  try {
    return vault.open(row.credentialEncrypted, sealedFor(projectId));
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
