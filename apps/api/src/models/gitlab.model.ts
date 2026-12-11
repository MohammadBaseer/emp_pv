// Database queries for gitlab. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Vault } from "../utils/vault.js";
import { hubStore } from "../models/hub-store.model.js";
import { type Tx } from "../tools/types.js";
import { GitLabProject } from "../integrations/gitlab.js";

const { aiEmployees, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `gitlab-token:${projectId}`;

/** What the hub keeps for GitLab besides the token. */
export const store = hubStore<{ userName: string; projects: GitLabProject[] }>("gitlab");

/** The GitLab projects this employee may use, and what they may do. */
export async function employeeGitLab(tx: Tx, orgId: string, employeeId: string) {
  const found = await store.employee(tx, orgId, employeeId);
  if (!found || found.connection.status !== "connected") return undefined;
  const chosen = found.connection.config.projects ?? [];
  return chosen.length ? { level: found.level, projectId: found.projectId, projects: chosen } : undefined;
}

/** The token of a project, opened only when it is needed. */
export async function gitlabToken(tx: Tx, vault: Vault, orgId: string, projectId: string) {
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
