// Database queries for notion. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Vault } from "../utils/vault.js";
import { hubStore } from "../models/hub-store.model.js";
import { type Tx } from "../tools/types.js";
import { NotionItem } from "../integrations/notion.js";

const { aiEmployees, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `notion-token:${projectId}`;

/** What the hub keeps for Notion besides the token. */
export const store = hubStore<{ botName: string; items: NotionItem[] }>("notion");

/** The workspace and items this employee may use, and what they may do. */
export async function employeeNotion(tx: Tx, orgId: string, employeeId: string) {
  const found = await store.employee(tx, orgId, employeeId);
  if (!found || found.connection.status !== "connected") return undefined;
  const allowed = found.connection.config.items ?? [];
  return allowed.length ? { level: found.level, projectId: found.projectId, workspace: found.connection.accountLabel, items: allowed } : undefined;
}

/** The token of a project, opened only when it is needed. */
export async function notionToken(tx: Tx, vault: Vault, orgId: string, projectId: string) {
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
