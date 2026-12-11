// Database queries for job descriptions. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { jobDescriptions, jobDescriptionVersions: versions, projects } = schema;

export type Version = typeof versions.$inferSelect;

export type Status = Version["status"];

export const hasProject = async (tx: Tx, orgId: string, id: string) =>
  (await tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))).length > 0;

export const find = (tx: Tx, orgId: string, id: string) =>
  tx.select().from(jobDescriptions).where(and(eq(jobDescriptions.id, id), eq(jobDescriptions.organizationId, orgId)));

export const history = (tx: Tx, id: string) =>
  tx.select().from(versions).where(eq(versions.jobDescriptionId, id)).orderBy(desc(versions.version));

export function selectDescriptions(tx: Tx, orgId: string, projectId: string) {
  return tx.select().from(jobDescriptions)
    .where(and(eq(jobDescriptions.organizationId, orgId), eq(jobDescriptions.projectId, projectId)))
    .orderBy(asc(jobDescriptions.createdAt), asc(jobDescriptions.title));
}

export function selectVersionsOf(tx: Tx, ids: string[]) {
  return tx.select().from(versions).where(inArray(versions.jobDescriptionId, ids)).orderBy(desc(versions.version));
}

export function insertDescription(tx: Tx, orgId: string, projectId: string, title: string) {
  return tx.insert(jobDescriptions).values({ organizationId: orgId, projectId, title: title }).returning();
}

export function insertFirstVersion(tx: Tx, orgId: string, descriptionId: string, contentMd: string, userId: string) {
  return tx.insert(versions)
    .values({ organizationId: orgId, jobDescriptionId: descriptionId, version: 1, contentMd: contentMd, authoredBy: userId })
    .returning();
}

export function saveDraft(tx: Tx, versionId: string, contentMd: string, authoredBy: string) {
  return tx.update(versions).set({ contentMd: contentMd, authoredBy }).where(eq(versions.id, versionId)).returning();
}

export function insertNextVersion(tx: Tx, orgId: string, id: string, version: number, contentMd: string, authoredBy: string) {
  return tx.insert(versions)
    .values({ organizationId: orgId, jobDescriptionId: id, version: version, contentMd: contentMd, authoredBy })
    .returning();
}

export function selectVersion(tx: Tx, own: SQL | undefined) {
  return tx.select().from(versions).where(own);
}

export function supersedeApproved(tx: Tx, descriptionId: string) {
  return tx.update(versions).set({ status: "superseded" })
    .where(and(eq(versions.jobDescriptionId, descriptionId), eq(versions.status, "approved")));
}

export function updateVersion(tx: Tx, own: SQL | undefined, to: Status, approval: { approvedBy?: string; approvedAt?: Date }) {
  return tx.update(versions).set({ status: to, ...approval }).where(own).returning();
}

export function retitle(tx: Tx, descriptionId: string, heading: string) {
  return tx.update(jobDescriptions).set({ title: heading }).where(eq(jobDescriptions.id, descriptionId));
}
