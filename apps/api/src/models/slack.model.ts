// Database queries for slack. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { type Vault } from "../utils/vault.js";
import { hubStore } from "../models/hub-store.model.js";
import { type Tx } from "../tools/types.js";
import { SlackChannel } from "../integrations/slack.js";

const { aiEmployees, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `slack-token:${projectId}`;

/** What the hub keeps for Slack besides the token. */
export const store = hubStore<{ teamId: string; botUserId: string; channels: SlackChannel[] }>("slack");

/** Slack's own word for "write" is "post". */
export const asLevel = (level: "read" | "write") => (level === "write" ? ("post" as const) : level);

/** The workspace and channels this employee may use, and what they may do. */
export async function employeeSlack(tx: Tx, orgId: string, employeeId: string) {
  const found = await store.employee(tx, orgId, employeeId);
  if (!found || found.connection.status !== "connected") return undefined;
  const allowed = (found.connection.config.channels ?? []).map(({ id, name }) => ({ id, name }));
  return allowed.length ? { level: asLevel(found.level), projectId: found.projectId, team: found.connection.accountLabel, channels: allowed } : undefined;
}

/** The token of a project, opened only when it is needed. */
export async function slackToken(tx: Tx, vault: Vault, orgId: string, projectId: string) {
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
