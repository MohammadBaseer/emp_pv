import { schema, withUser } from "@uswah/db";
import { and, asc, eq, sql, inArray, type SQL } from "drizzle-orm";
import { type Db } from "../utils/db.js";
import { type Tx } from "../tools/types.js";

const { memberships, organizations, projects, taskRuns, tasks, runJobs } = schema;

export function listMemberships(db: Db, userId: string) {
  return withUser(db, userId, (tx) =>
    tx
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, role: memberships.role, status: organizations.status })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
      .where(eq(memberships.userId, userId))
      .orderBy(asc(organizations.name)),
  );
}

/** A person's role in one organization, and whether that organization is active. */
export function findMembership(tx: Tx, orgId: string, userId: string) {
  return tx
    .select({ role: memberships.role, status: organizations.status })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
    .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId)));
}

export const projectFields = { id: projects.id, name: projects.name, key: projects.key, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt, brief: projects.briefMd };

export function insertOrganization(tx: Tx, id: string, input: { name: string; slug: string }) {
  return tx.insert(organizations).values({ id, ...input });
}

export function insertOwner(tx: Tx, id: string, userId: string) {
  return tx.insert(memberships).values({ organizationId: id, userId: userId, role: "owner" });
}

export function findOrganization(tx: Tx, orgId: string) {
  return tx.select({ id: organizations.id, name: organizations.name, slug: organizations.slug }).from(organizations).where(eq(organizations.id, orgId));
}

export function selectProjects(tx: Tx, orgId: string) {
  return tx.select(projectFields).from(projects).where(eq(projects.organizationId, orgId)).orderBy(asc(projects.name));
}

export function insertProject(tx: Tx, orgId: string, input: { name: string; key: string }) {
  return tx.insert(projects).values({ organizationId: orgId, ...input }).returning(projectFields);
}

export function lockOrganizationRuns(tx: Tx, orgId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
}

export function findProject(tx: Tx, own: SQL | undefined) {
  return tx.select(projectFields).from(projects).where(own);
}

export function findRunningRun(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: taskRuns.id }).from(taskRuns)
    .innerJoin(tasks, eq(tasks.id, taskRuns.taskId))
    .where(and(eq(taskRuns.organizationId, orgId), eq(tasks.projectId, projectId), eq(taskRuns.status, "running"))).limit(1);
}

export function updateProjectFields(tx: Tx, own: SQL | undefined, rename: boolean, archive: boolean, restore: boolean, briefChanged: boolean, input: { name?: string; brief?: string }) {
  return tx.update(projects)
    .set({ ...(rename ? { name: input.name } : {}), ...(archive ? { archivedAt: new Date() } : {}), ...(restore ? { archivedAt: null } : {}), ...(briefChanged ? { briefMd: input.brief || null } : {}) })
    .where(own).returning(projectFields);
}

export function setStopped(tx: Tx, own: SQL | undefined, paused: boolean) {
  return tx.update(projects).set({ stoppedAt: paused ? new Date() : null }).where(own).returning(projectFields);
}

export function selectProjectTasks(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.organizationId, orgId), eq(tasks.projectId, projectId)));
}

export function cancelRunsOfTasks(tx: Tx, orgId: string, working: ReturnType<typeof selectProjectTasks>) {
  return tx.update(taskRuns).set({ status: "cancelled", error: null, finishedAt: new Date() })
    .where(and(eq(taskRuns.organizationId, orgId), eq(taskRuns.status, "running"), inArray(taskRuns.taskId, working)))
    .returning({ id: taskRuns.id, taskId: taskRuns.taskId });
}

export function deleteRunJobs(tx: Tx, orgId: string, runIds: string[]) {
  return tx.delete(runJobs).where(and(eq(runJobs.organizationId, orgId), inArray(runJobs.runId, runIds)));
}

export function returnTasksToTodo(tx: Tx, orgId: string, taskIds: string[]) {
  return tx.update(tasks).set({ status: "todo" })
    .where(and(eq(tasks.organizationId, orgId), inArray(tasks.id, taskIds), eq(tasks.status, "in_progress")));
}
