// Database queries for memories. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { aiEmployees, memories } = schema;

export const employee = (orgId: string, id: string) => and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId));

export const memory = (orgId: string, id: string) => and(eq(memories.id, id), eq(memories.organizationId, orgId));

export function findEmployee(tx: Tx, orgId: string, id: string) {
  return tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id));
}

export function selectMemories(tx: Tx, orgId: string, id: string) {
  return tx.select().from(memories)
    .where(and(eq(memories.employeeId, id), eq(memories.organizationId, orgId)))
    .orderBy(desc(memories.pinned), desc(memories.createdAt));
}

export function lockEmployee(tx: Tx, orgId: string, id: string) {
  return tx.select({ projectId: aiEmployees.projectId }).from(aiEmployees).where(employee(orgId, id)).for("update");
}

export function countMemories(tx: Tx, orgId: string, id: string) {
  return tx.select({ total: count() }).from(memories).where(and(eq(memories.employeeId, id), eq(memories.organizationId, orgId)));
}

export function insertMemory(tx: Tx, orgId: string, id: string, input: Pick<typeof memories.$inferInsert, "content" | "pinned">, projectId: string, userId: string) {
  return tx.insert(memories)
    .values({ ...input, organizationId: orgId, projectId: projectId, employeeId: id, createdBy: userId })
    .returning();
}

export function updateMemoryById(tx: Tx, orgId: string, memoryId: string, input: { content?: string; pinned?: boolean }) {
  return tx.update(memories)
      // Pinning is not an edit of the note.
      .set({ ...input, ...(input.content === undefined ? {} : { editedAt: new Date() }) })
      .where(memory(orgId, memoryId)).returning();
}

export function deleteMemoryById(tx: Tx, orgId: string, memoryId: string) {
  return tx.delete(memories).where(memory(orgId, memoryId)).returning({ id: memories.id });
}

// ---- Team notes: notes of a project that every employee of it is given (no employee on the row). ----

const { memorySuggestions: suggestions, projects } = schema;

export function findProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)));
}

export function lockProject(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))).for("update");
}

const teamNotes = (orgId: string, projectId: string) => and(isNull(memories.employeeId), eq(memories.projectId, projectId), eq(memories.organizationId, orgId));

export function selectTeamMemories(tx: Tx, orgId: string, projectId: string) {
  return tx.select().from(memories).where(teamNotes(orgId, projectId)).orderBy(desc(memories.pinned), desc(memories.createdAt));
}

export function countTeamMemories(tx: Tx, orgId: string, projectId: string) {
  return tx.select({ total: count() }).from(memories).where(teamNotes(orgId, projectId));
}

export function insertTeamMemory(tx: Tx, orgId: string, projectId: string, input: Pick<typeof memories.$inferInsert, "content" | "pinned" | "type"> & { source?: string }, userId: string) {
  return tx.insert(memories).values({ ...input, organizationId: orgId, projectId, employeeId: null, createdBy: userId }).returning();
}

// ---- What an employee may learn from a correction. ----

export function selectSuggestions(tx: Tx, orgId: string, employeeId: string) {
  return tx.select({ id: suggestions.id, cause: suggestions.cause, content: suggestions.content, createdAt: suggestions.createdAt, approvalId: suggestions.approvalId })
    .from(suggestions).where(and(eq(suggestions.employeeId, employeeId), eq(suggestions.organizationId, orgId), eq(suggestions.status, "pending"))).orderBy(desc(suggestions.createdAt)).limit(20);
}

export function lockSuggestion(tx: Tx, orgId: string, id: string) {
  return tx.select().from(suggestions).where(and(eq(suggestions.id, id), eq(suggestions.organizationId, orgId))).for("update");
}

export function decideSuggestion(tx: Tx, orgId: string, id: string, status: "accepted" | "dismissed", userId: string) {
  return tx.update(suggestions).set({ status, decidedBy: userId, decidedAt: new Date() }).where(and(eq(suggestions.id, id), eq(suggestions.organizationId, orgId))).returning({ id: suggestions.id });
}

export function insertSuggestion(tx: Tx, orgId: string, input: { projectId: string; employeeId: string; approvalId: string; cause: string; content: string }) {
  return tx.insert(suggestions).values({ ...input, organizationId: orgId }).onConflictDoNothing().returning({ id: suggestions.id });
}

export function insertLearnedMemory(tx: Tx, orgId: string, input: { projectId: string; employeeId: string | null; content: string }, userId: string) {
  return tx.insert(memories).values({ ...input, organizationId: orgId, type: "preference", source: "learned", createdBy: userId }).returning();
}

export function findDecidedApproval(tx: Tx, orgId: string, approvalId: string) {
  const { approvals } = schema;
  return tx.select({ id: approvals.id, projectId: approvals.projectId, employeeId: approvals.employeeId, action: approvals.action, summary: approvals.summary, status: approvals.status, payload: approvals.payload, editedPayload: approvals.editedPayload, decisionNote: approvals.decisionNote })
    .from(approvals).where(and(eq(approvals.id, approvalId), eq(approvals.organizationId, orgId)));
}

export function countPendingSuggestions(tx: Tx, orgId: string, employeeId: string) {
  return tx.select({ total: count() }).from(suggestions).where(and(eq(suggestions.employeeId, employeeId), eq(suggestions.organizationId, orgId), eq(suggestions.status, "pending")));
}
