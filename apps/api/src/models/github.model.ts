// Database queries for github. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { hubStore } from "../models/hub-store.model.js";
import { type Tx } from "../tools/types.js";

const { aiEmployees, projects } = schema;

/** An installation the connecting admin can reach, with the repository ids they can reach in it. */
export type GitHubAccount = { installationId: number; login: string; avatarUrl: string; repositoryIds: number[] };

export interface GitHubRepository {
  repositoryId: number; installationId: number; fullName: string; private: boolean; description: string | null; defaultBranch: string; branch: string;
}

/** What the hub keeps for GitHub. `repo` is the main repository. The app needs no stored credential per project. */
export const githubStore = hubStore<{ repo: string | null; accounts: GitHubAccount[]; repositories: GitHubRepository[] }>("github");

/** In the hub, "code" is "write" with a mark in the scope, and an employee's own repository is part of the scope too. */
export const asAccess = ({ level, scope }: { level: "read" | "write"; scope: Record<string, unknown> }) => ({
  level: level === "write" && scope.code === true ? ("code" as const) : level,
  repo: typeof scope.repo === "string" ? scope.repo : null,
});

/** The repository this employee may use and what they may do there. */
export async function employeeRepo(tx: Tx, orgId: string, employeeId: string) {
  const found = await githubStore.employee(tx, orgId, employeeId);
  if (!found) return undefined;
  const { level, repo: own } = asAccess(found);
  const repo = own ?? found.connection.config.repo;
  const selected = found.connection.config.repositories?.find((r) => r.fullName === repo);
  return selected && { repo: selected.fullName, branch: selected.branch, level, projectId: found.projectId, installationId: selected.installationId, repositoryId: selected.repositoryId };
}

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function findEmployee(tx: Tx, orgId: string, projectId: string, employeeId: string) {
  return tx.select({ status: aiEmployees.status }).from(aiEmployees)
    .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)));
}
