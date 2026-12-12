// Database queries for chat. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, chatMessages, jobDescriptionVersions: versions, knowledgeDocuments, memories, projects, usageRecords } = schema;

export const employee = (orgId: string, id: string) => and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId));

export const ofPerson = (orgId: string, employeeId: string, userId: string) =>
  and(eq(chatMessages.organizationId, orgId), eq(chatMessages.employeeId, employeeId), eq(chatMessages.userId, userId));

// The conversation that is going on now. Archived ones are kept apart and the employee never sees them.
export const mine = (orgId: string, employeeId: string, userId: string) => and(ofPerson(orgId, employeeId, userId), isNull(chatMessages.archivedAt));

export function findEmployee(tx: Tx, orgId: string, id: string) {
  return tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id));
}

export function selectCurrent(tx: Tx, orgId: string, id: string, userId: string, limit: number) {
  return tx.select().from(chatMessages).where(mine(orgId, id, userId)).orderBy(desc(chatMessages.createdAt)).limit(limit);
}

export function lockOrganizationStarts(tx: Tx, orgId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
}

export function selectEmployee(tx: Tx, orgId: string, id: string) {
  return tx.select().from(aiEmployees).where(employee(orgId, id));
}

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ model: projects.llmModel, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt, brief: projects.briefMd }).from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function findApprovedJob(tx: Tx, orgId: string, jobDescriptionId: string) {
  return tx.select().from(versions).where(and(eq(versions.jobDescriptionId, jobDescriptionId), eq(versions.organizationId, orgId), eq(versions.status, "approved")));
}

/** The employee's own notes, and the notes of the whole project (team notes), pinned first and newest first. */
export function selectNotes(tx: Tx, orgId: string, id: string, projectId: string) {
  return tx.select({ id: memories.id, content: memories.content, pinned: memories.pinned }).from(memories)
    .where(and(eq(memories.organizationId, orgId), or(eq(memories.employeeId, id), and(isNull(memories.employeeId), eq(memories.projectId, projectId)))))
    .orderBy(desc(memories.pinned), desc(memories.createdAt));
}

export function selectDocuments(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: knowledgeDocuments.id, title: knowledgeDocuments.title, content: knowledgeDocuments.content }).from(knowledgeDocuments)
    .where(and(eq(knowledgeDocuments.projectId, projectId), eq(knowledgeDocuments.organizationId, orgId)))
    .orderBy(asc(knowledgeDocuments.createdAt));
}

export function selectRecent(tx: Tx, orgId: string, id: string, userId: string, limit: number) {
  return tx.select({ sender: chatMessages.sender, content: chatMessages.content }).from(chatMessages)
    .where(mine(orgId, id, userId)).orderBy(desc(chatMessages.createdAt)).limit(limit);
}

export function insertUsageRecord(tx: Tx, orgId: string, projectId: string, id: string, replyId: string) {
  return tx.insert(usageRecords).values({ runId: replyId, organizationId: orgId, projectId: projectId, employeeId: id });
}

export function saveCost(tx: Tx, orgId: string, replyId: string, cost: number) {
  return tx.update(usageRecords).set({ costMicroUsd: cost })
    .where(and(eq(usageRecords.runId, replyId), eq(usageRecords.organizationId, orgId)));
}

export function insertExchange(tx: Tx, base: { organizationId: string; projectId: string; employeeId: string; userId: string }, message: string, asked: Date, replyId: string, text: string, suggestion: { title: string; description: string } | undefined) {
  return tx.insert(chatMessages).values([
      { ...base, sender: "user", content: message, createdAt: asked },
      // Always after the question, also on a clock too coarse to tell them apart.
      { ...base, id: replyId, sender: "employee", content: text || (suggestion ? "I suggest this task." : "I have no answer to that."), suggestion, createdAt: new Date(Math.max(Date.now(), asked.getTime() + 1)) },
    ]).returning();
}

export function deleteCurrent(tx: Tx, orgId: string, id: string, userId: string) {
  return tx.delete(chatMessages).where(mine(orgId, id, userId));
}

export function archiveCurrent(tx: Tx, orgId: string, id: string, userId: string) {
  return tx.update(chatMessages).set({ archivedAt: new Date() }).where(mine(orgId, id, userId)).returning({ id: chatMessages.id });
}

export function selectArchived(tx: Tx, orgId: string, id: string, userId: string, limit: number) {
  return tx.select().from(chatMessages).where(and(ofPerson(orgId, id, userId), isNotNull(chatMessages.archivedAt)))
    .orderBy(desc(chatMessages.archivedAt), asc(chatMessages.createdAt)).limit(limit);
}

export function deleteArchived(tx: Tx, orgId: string, id: string, userId: string) {
  return tx.delete(chatMessages).where(and(ofPerson(orgId, id, userId), isNotNull(chatMessages.archivedAt)));
}
