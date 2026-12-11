// Database queries for memories. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, count, desc, eq } from "drizzle-orm";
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
