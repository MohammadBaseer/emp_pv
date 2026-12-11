// Database queries for knowledge. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { knowledgeDocuments: documents, projects } = schema;

/** What a list shows; the text itself is loaded one document at a time. */
export const summary = {
  id: documents.id, title: documents.title, createdAt: documents.createdAt, updatedAt: documents.updatedAt,
  chars: sql<number>`char_length(${documents.content})`.mapWith(Number),
};

export const project = (orgId: string, id: string) => and(eq(projects.id, id), eq(projects.organizationId, orgId));

export const document = (orgId: string, id: string) => and(eq(documents.id, id), eq(documents.organizationId, orgId));

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(project(orgId, projectId));
}

export function selectSummaries(tx: Tx, orgId: string, projectId: string) {
  return tx.select(summary).from(documents)
    .where(and(eq(documents.organizationId, orgId), eq(documents.projectId, projectId)))
    .orderBy(asc(documents.createdAt));
}

export function selectContents(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: documents.id, title: documents.title, content: documents.content }).from(documents)
    .where(and(eq(documents.organizationId, orgId), eq(documents.projectId, projectId)))
    .orderBy(asc(documents.createdAt));
}

export function findDocument(tx: Tx, orgId: string, documentId: string) {
  return tx.select().from(documents).where(document(orgId, documentId));
}

export function lockProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(project(orgId, projectId)).for("update");
}

export function insertDocument(tx: Tx, orgId: string, projectId: string, input: { title: string; content: string }, userId: string) {
  return tx.insert(documents)
    .values({ ...input, organizationId: orgId, projectId, createdBy: userId })
    .returning();
}

export function findDocumentProject(tx: Tx, orgId: string, documentId: string) {
  return tx.select({ projectId: documents.projectId }).from(documents).where(document(orgId, documentId));
}

export function updateDocumentById(tx: Tx, orgId: string, documentId: string, input: { title?: string; content?: string }) {
  return tx.update(documents).set(input).where(document(orgId, documentId)).returning();
}

export function deleteDocumentById(tx: Tx, orgId: string, documentId: string) {
  return tx.delete(documents).where(document(orgId, documentId)).returning({ id: documents.id });
}

export function selectSizes(tx: Tx, orgId: string, projectId: string, replacing: string | undefined) {
  return tx.select({ chars: summary.chars }).from(documents)
    .where(and(eq(documents.organizationId, orgId), eq(documents.projectId, projectId), replacing ? ne(documents.id, replacing) : undefined));
}
